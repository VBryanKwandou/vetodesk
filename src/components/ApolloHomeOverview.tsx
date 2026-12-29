"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  Bot,
  Check,
  ChevronRight,
  Coins,
  Eye,
  EyeOff,
  Flame,
  Fuel,
  Landmark,
  Pause,
  Play,
  Plug,
  RefreshCw,
  SlidersHorizontal,
  TrendingUp,
  Trophy,
  Volume2,
} from "lucide-react";
import { apiFetch, apiUrl } from "@/lib/api-client";
import { useAppContext } from "./AppContext";
import type { ForwardTestSessionState } from "@/lib/forward-test/types";
import type { BacktestRequest } from "@/components/ApolloBacktestView";

export type WorkspaceTabId = "HOME" | "SPOT" | "FUTURES" | "LOGS" | "MINE";
export type HomeShortcutTarget =
  | "EXCHANGES"
  | "API"
  | "GAS"
  | "PROFIT"
  | "RANKING"
  | "STRATEGY";

interface RunningBotRow {
  id: string;
  exchangeName: string;
  strategyId: string;
  strategyName: string;
  method: string;
  pair: string;
  timeframe: string;
  capitalUsd: number;
  status: "ACTIVE" | "PAUSED" | "STOPPED";
  backtestReturnPct: number | null;
  backtestSharpe: number | null;
  lastSignal: string;
}

const BANNER_SLIDES = [
  {
    title: "7x24 hours cloud trading,",
    subtitle: "Make your profits uninterrupted!",
    badge: "CLOUD SERVER ACTIVE",
  },
  {
    title: "26 Exchange APIs,",
    subtitle: "International, Indonesia CEX & Solana DEX ready.",
    badge: "AES-256 ENCRYPTED",
  },
  {
    title: "Gas Fee Waiver Live,",
    subtitle: "Zero fee on indicator & cloud strategies (<= 1% CF).",
    badge: "$0.00 GAS FEE",
  },
  {
    title: "10-Year & 9.3Y Backtest,",
    subtitle: "525 models verified across 1m to 1d timeframes.",
    badge: "19/19 STRESS PASS",
  },
] as const;

export function ApolloHomeOverview({
  onSelectTab,
  onOpenShortcut,
  onOpenStrategyList,
  onOpenBacktest,
}: {
  onSelectTab: (tab: WorkspaceTabId) => void;
  onOpenShortcut: (target: HomeShortcutTarget) => void;
  onOpenStrategyList: (marketType: "SPOT" | "FUTURES", filter: string) => void;
  onOpenBacktest: (req: BacktestRequest) => void;
}) {
  const { token } = useAppContext();
  const [slideIdx, setSlideIdx] = useState(0);
  const [hideBalance, setHideBalance] = useState(false);
  const [bots, setBots] = useState<RunningBotRow[]>([]);
  const [fwd, setFwd] = useState<ForwardTestSessionState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const fRes = await fetch(apiUrl("/api/forward-test/state"), { cache: "no-store" });
      if (fRes.ok) {
        const j = (await fRes.json()) as { session?: ForwardTestSessionState };
        if (j.session) setFwd(j.session);
      }
    } catch {
      // keep silent
    }
    if (token) {
      const res = await apiFetch<{ bots?: RunningBotRow[] }>("/api/bots/configs", {}, token);
      if (res.ok && res.data.bots) setBots(res.data.bots);
    }
  }, [token]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const id = setInterval(() => {
      setSlideIdx((i) => (i + 1) % BANNER_SLIDES.length);
    }, 5500);
    return () => clearInterval(id);
  }, []);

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
      if (res.ok) await loadData();
    } finally {
      setBusyId(null);
    }
  };

  const slide = BANNER_SLIDES[slideIdx];
  const equityUsd = fwd?.equityUsd ?? 100_000;
  const totalPnlUsd = (fwd?.realizedPnlUsd ?? 0) + (fwd?.unrealizedPnlUsd ?? 0);

  const quickActions: Array<{
    id: HomeShortcutTarget;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: "EXCHANGES", label: "Exchanges", icon: Landmark },
    { id: "API", label: "API", icon: Plug },
    { id: "GAS", label: "Gas", icon: Fuel },
    { id: "PROFIT", label: "Profit", icon: TrendingUp },
    { id: "RANKING", label: "Ranking", icon: Trophy },
    { id: "STRATEGY", label: "Strategy", icon: SlidersHorizontal },
  ];

  const strategyCards: Array<{
    title: string;
    desc: string;
    tags: string[];
    hot: boolean;
    icon: React.ComponentType<{ className?: string }>;
    onClick: () => void;
  }> = [
    {
      title: "Spot Classic",
      desc: "Execute low-price buy and high-price sell with just one click, 24/7",
      tags: ["Oscillating", "Bull", "Dynamic parameter"],
      hot: false,
      icon: Coins,
      onClick: () => onOpenStrategyList("SPOT", "ALL"),
    },
    {
      title: "CTA-Spot",
      desc: "Capture market trends, enhance trading efficiency, and increase returns",
      tags: ["Bull", "Signal Trading", "Dynamic parameter"],
      hot: false,
      icon: TrendingUp,
      onClick: () => onOpenStrategyList("SPOT", "CTA-Spot"),
    },
    {
      title: "Futures Classic",
      desc: "Efficient and stable trading to easily navigate market fluctuations",
      tags: ["USDT-M", "Oscillating", "Dynamic parameter"],
      hot: true,
      icon: BarChart3,
      onClick: () => onOpenStrategyList("FUTURES", "ALL"),
    },
    {
      title: "CTA-Futures",
      desc: "Capture multi-timeframe perpetual trends with dynamic stops and trend signals",
      tags: ["USDT-M", "Long/Short", "Dynamic parameter"],
      hot: true,
      icon: Bot,
      onClick: () => onOpenStrategyList("FUTURES", "CTA-Futures"),
    },
  ];

  return (
    <div className="space-y-4">
      {/* ApolloBot-Style 7x24 Cloud Trading Hero Carousel (apollo_ui_1.jpg) */}
      <section
        className="ledger-card relative overflow-hidden p-5 sm:p-7"
        style={{
          backgroundImage:
            "radial-gradient(circle at 82% 24%, color-mix(in srgb, var(--action-primary) 28%, transparent) 0%, transparent 56%)",
        }}
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-xl">
            <span
              className="inline-block rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider"
              style={{
                backgroundColor: "var(--action-primary)",
                color: "var(--on-action-primary)",
              }}
            >
              {slide.badge}
            </span>
            <h1 className="mt-3 font-display text-2xl font-bold leading-snug sm:text-3xl">
              {slide.title}
              <br />
              {slide.subtitle}
            </h1>
            <div className="mt-4 flex items-center gap-2">
              {BANNER_SLIDES.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSlideIdx(idx)}
                  aria-label={`Show banner slide ${idx + 1}`}
                  className="h-2 rounded-full transition-all"
                  style={{
                    width: idx === slideIdx ? 22 : 8,
                    backgroundColor:
                      idx === slideIdx ? "var(--action-primary)" : "var(--border-strong)",
                  }}
                />
              ))}
            </div>
          </div>

          {/* Compact Live Balance & Today's PnL Strip */}
          <div className="ledger-sunken grid min-w-[260px] grid-cols-2 gap-4 p-4 font-mono">
            <div>
              <div className="flex items-center gap-1.5 text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                <span>Cloud Equity</span>
                <button
                  type="button"
                  onClick={() => setHideBalance((v) => !v)}
                  aria-label={hideBalance ? "Show balance" : "Hide balance"}
                >
                  {hideBalance ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
              <strong className="mt-1 block text-lg tabular-nums">
                {hideBalance
                  ? "******"
                  : `$${equityUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </strong>
              <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                Tick #{fwd?.tickCount ?? 0} · {fwd?.computeBudget?.cfComputeUsagePct?.toFixed(3) ?? "0.000"}% CF
              </span>
            </div>
            <div className="text-right">
              <span className="block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                Today&apos;s PnL
              </span>
              <strong
                className="mt-1 block text-lg tabular-nums"
                style={{
                  color: totalPnlUsd >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                }}
              >
                {hideBalance
                  ? "******"
                  : `${totalPnlUsd >= 0 ? "+" : "-"}$${Math.abs(totalPnlUsd).toFixed(2)}`}
              </strong>
              <button
                type="button"
                onClick={() => onSelectTab("SPOT")}
                className="text-[10px] font-semibold"
                style={{ color: "var(--action-primary)" }}
              >
                View Positions
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Exact 6 Circular Quick-Action Icons from apollo_ui_1.jpg */}
      <section className="grid grid-cols-6 gap-1.5 py-1 sm:gap-3">
        {quickActions.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenShortcut(item.id)}
              className="group flex flex-col items-center justify-center gap-1.5 py-1.5 text-center"
            >
              <span
                className="flex h-11 w-11 items-center justify-center rounded-full border transition-colors group-hover:border-[var(--action-primary)] sm:h-12 sm:w-12"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--action-primary)",
                }}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="font-sans text-[10px] font-medium sm:text-xs" style={{ color: "var(--ink-secondary)" }}>
                {item.label}
              </span>
            </button>
          );
        })}
      </section>

      {/* Exact Announcement Strip from apollo_ui_1.jpg */}
      <button
        type="button"
        onClick={() => onOpenShortcut("GAS")}
        className="ledger-card flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:border-[var(--action-primary)]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Volume2 className="h-4 w-4 shrink-0" style={{ color: "var(--ink-secondary)" }} />
          <span className="truncate text-xs font-medium" style={{ color: "var(--ink-primary)" }}>
            Announcement of Gas Fee Waiver for All Indicator &amp; Cloud Strategies
          </span>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0" style={{ color: "var(--ink-muted)" }} />
      </button>

      {/* Exact 4 Strategies Cards from apollo_ui_1.jpg */}
      <section className="space-y-3 pt-1">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Strategies</h2>
          <button
            type="button"
            onClick={() => onOpenShortcut("RANKING")}
            className="inline-flex items-center gap-1 font-mono text-xs font-semibold"
            style={{ color: "var(--action-primary)" }}
          >
            <span>525 Models</span>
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
                onClick={card.onClick}
                className="ledger-card group flex flex-col justify-between p-4 text-left transition-colors hover:border-[var(--action-primary)] sm:p-5"
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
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
                    />
                  </div>
                  <p className="mt-2.5 text-xs leading-relaxed sm:text-sm" style={{ color: "var(--ink-secondary)" }}>
                    {card.desc}
                  </p>
                </div>

                <div className="mt-3 flex flex-wrap gap-3 font-sans text-[11px]" style={{ color: "var(--ink-muted)" }}>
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

      {/* Compact Live Cloud Bots Summary (Neon PostgreSQL) */}
      <section className="ledger-card overflow-hidden">
        <div
          className="flex items-center justify-between gap-2 border-b px-4 py-3"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4" style={{ color: "var(--action-primary)" }} />
            <h3 className="font-display text-sm font-bold">
              Active Cloud Bots ({bots.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 font-mono text-[10px]"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Sync</span>
          </button>
        </div>

        <div className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
          {bots.length === 0 ? (
            <div className="px-4 py-5 text-center font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
              No custom bot saved yet. Tap Spot or Futures to launch a bot.
            </div>
          ) : (
            bots.slice(0, 6).map((bot) => {
              const sym = bot.pair.split("/")[0] || "BTC";
              const isFut = bot.method.toUpperCase().includes("FUT") || bot.method.toUpperCase().includes("DCA");
              return (
                <div
                  key={bot.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  style={{ borderColor: "var(--border-hairline)" }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold">{bot.strategyName}</div>
                    <div className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                      {bot.exchangeName} · {bot.pair} ({bot.timeframe}) · ${bot.capitalUsd.toLocaleString("en-US")}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenBacktest({
                          symbol: sym,
                          strategyLabel: bot.strategyName,
                          marketType: isFut ? "FUTURES" : "SPOT",
                          initialOrderUsd: Math.min(1000, Math.max(100, Math.round(bot.capitalUsd))),
                        })
                      }
                      className="btn-secondary px-2.5 py-1 font-mono text-[10px]"
                    >
                      Backtest
                    </button>
                    <button
                      type="button"
                      disabled={busyId === bot.id}
                      onClick={() => handleToggleBot(bot)}
                      className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 font-mono text-[10px] disabled:opacity-50"
                    >
                      {bot.status === "ACTIVE" ? (
                        <Pause className="h-3 w-3" />
                      ) : (
                        <Play className="h-3 w-3" />
                      )}
                      <span>{bot.status === "ACTIVE" ? "Pause" : "Resume"}</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
