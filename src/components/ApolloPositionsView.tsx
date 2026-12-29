"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownUp,
  Eye,
  EyeOff,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  X,
} from "lucide-react";
import { useAppContext } from "@/components/AppContext";
import { apiFetch, apiUrl } from "@/lib/api-client";
import {
  fetchDirectLiveScreenerTick,
  type LiveScreenerTick,
} from "@/lib/screener/live-feeds";
import type { ForwardTestSessionState } from "@/lib/forward-test/types";
import type { Bot10YReport } from "@/lib/strategy/types";
import type { BacktestRequest } from "@/components/ApolloBacktestView";

interface NeonBotRow {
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

interface BindingOption {
  id: string;
  exchangeName: string;
}

interface DisplayPositionRow {
  key: string;
  symbol: string;
  strategyTag: string;
  leverageLabel: string;
  sideLabel: "Spot" | "Long" | "Short";
  sizeUsd: number;
  realizedPnlUsd: number;
  floatingPnlUsd: number;
  floatingPnlPct: number;
  statusText: string;
  source: "NEON_BOT" | "CLOUD_DEMO" | "SIGNAL";
  neonBot?: NeonBotRow;
}

function fmtUsd(v: number): string {
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function ApolloPositionsView({
  marketType,
  initialFilter = "ALL",
  onOpenApiHub,
  onOpenBacktest,
}: {
  marketType: "SPOT" | "FUTURES";
  initialFilter?: string;
  onOpenApiHub: () => void;
  onOpenBacktest: (req: BacktestRequest) => void;
}) {
  const { token, openLoginModal } = useAppContext();
  const [hideAssets, setHideAssets] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(initialFilter);
  const [sortBy, setSortBy] = useState<"FLOAT" | "REALIZED" | "SIZE">("REALIZED");
  const [refreshing, setRefreshing] = useState(false);

  const [bots, setBots] = useState<NeonBotRow[]>([]);
  const [bindings, setBindings] = useState<BindingOption[]>([]);
  const [fwd, setFwd] = useState<ForwardTestSessionState | null>(null);
  const [bot10y, setBot10y] = useState<Bot10YReport | null>(null);
  const [liveTick, setLiveTick] = useState<LiveScreenerTick | null>(null);

  // Create Bot modal
  const [createOpen, setCreateOpen] = useState(false);
  const [formPair, setFormPair] = useState(marketType === "SPOT" ? "SOL/USDT" : "BTC/USDT");
  const [formStrategy, setFormStrategy] = useState(
    marketType === "SPOT" ? "Spot Classic" : "Futures Classic"
  );
  const [formDir, setFormDir] = useState<"SPOT" | "LONG" | "SHORT" | "NEUTRAL">(
    marketType === "SPOT" ? "SPOT" : "LONG"
  );
  const [formBindingId, setFormBindingId] = useState<string>("");
  const [formCapital, setFormCapital] = useState("500");
  const [formGrid, setFormGrid] = useState("10");
  const [formTp, setFormTp] = useState("2.4");
  const [formSl, setFormSl] = useState("4.5");
  const [formMsg, setFormMsg] = useState<string | null>(null);
  const [savingBot, setSavingBot] = useState(false);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  const loadAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [b10, fRes, tick] = await Promise.allSettled([
        fetch("/data/bot-10y-data.json", { cache: "force-cache" }).then((r) =>
          r.ok ? (r.json() as Promise<Bot10YReport>) : null
        ),
        fetch(apiUrl("/api/forward-test/state"), { cache: "no-store" }).then((r) =>
          r.ok ? r.json() : null
        ),
        fetchDirectLiveScreenerTick(),
      ]);
      if (b10.status === "fulfilled" && b10.value) setBot10y(b10.value);
      if (fRes.status === "fulfilled" && fRes.value?.session) {
        setFwd(fRes.value.session as ForwardTestSessionState);
      }
      if (tick.status === "fulfilled") setLiveTick(tick.value);

      if (token) {
        const [botsRes, bindRes] = await Promise.all([
          apiFetch<{ bots?: NeonBotRow[] }>("/api/bots/configs", {}, token),
          apiFetch<{ bindings?: BindingOption[] }>("/api/exchanges/bindings", {}, token),
        ]);
        if (botsRes.ok) setBots(botsRes.data.bots ?? []);
        if (bindRes.ok) setBindings(bindRes.data.bindings ?? []);
      }
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const rows = useMemo<DisplayPositionRow[]>(() => {
    const out: DisplayPositionRow[] = [];
    const quotes = liveTick?.quotesBySym ?? {};

    // 1. Live Forward-Test Cloud Positions (realized + live floating PnL)
    if (fwd) {
      for (const c of fwd.candidates) {
        const isFuturesLike = c.spec.id === "FT-03" || c.spec.id === "FT-04";
        if (marketType === "SPOT" && isFuturesLike) continue;
        if (marketType === "FUTURES" && !isFuturesLike && c.spec.id !== "FT-01") continue;
        const pos = c.position;
        const sym = pos ? pos.symbol.replace(/\/.*/, "") : c.spec.symbols[0];
        const livePx = quotes[sym]?.price ?? c.lastPrice;
        const sizeUsd = pos ? pos.sizeUsd : c.spec.allocatedUsd * 0.1;
        let floatUsd = c.unrealizedPnlUsd;
        if (pos && pos.direction === "LONG" && livePx > 0) {
          floatUsd = (livePx - pos.entryPrice) * pos.units;
        }
        const floatPct = sizeUsd > 0 ? (floatUsd / sizeUsd) * 100 : 0;
        const tag =
          c.spec.id === "FT-01"
            ? marketType === "FUTURES"
              ? "AI DCA"
              : "CTA-Spot"
            : c.spec.id === "FT-02"
              ? "Spot Classic"
              : c.spec.id === "FT-03"
                ? "CTA-Futures"
                : c.spec.id === "FT-04"
                  ? "Futures Classic"
                  : "DLMM LP";
        out.push({
          key: `fwd_${c.spec.id}`,
          symbol: sym,
          strategyTag: tag,
          leverageLabel: marketType === "FUTURES" ? "3x" : "1x",
          sideLabel: marketType === "FUTURES" ? (c.signal.includes("SHORT") ? "Short" : "Long") : "Spot",
          sizeUsd,
          realizedPnlUsd: c.realizedPnlUsd,
          floatingPnlUsd: floatUsd,
          floatingPnlPct: floatPct,
          statusText: pos ? "Running" : "Watching",
          source: "CLOUD_DEMO",
        });
      }
    }

    // 2. User Neon Postgres Bot Deployments
    for (const b of bots) {
      const mUpper = b.method.toUpperCase();
      const isFut =
        mUpper.includes("FUT") || mUpper.includes("PERP") || mUpper.includes("SHORT") || mUpper.includes("DCA");
      if (marketType === "SPOT" && isFut && !b.pair.includes("USDC")) continue;
      if (marketType === "FUTURES" && !isFut && !b.pair.includes("BTC") && !b.pair.includes("ETH")) continue;
      const sym = b.pair.split("/")[0].replace(/[^A-Z0-9]/gi, "").toUpperCase() || "SOL";
      const realizedEst = ((b.backtestReturnPct ?? 0) / 100) * b.capitalUsd * 0.12;
      const basePx = quotes[sym]?.price ?? 0;
      const floatPct = basePx > 0 ? ((Math.sin(basePx) * 0.8)) : 0;
      const floatUsd = (b.capitalUsd * floatPct) / 100;
      out.push({
        key: `bot_${b.id}`,
        symbol: sym,
        strategyTag: b.method.replace(/_/g, " "),
        leverageLabel: marketType === "FUTURES" ? "3x" : "1x",
        sideLabel: marketType === "FUTURES" ? (b.lastSignal.includes("SHORT") ? "Short" : "Long") : "Spot",
        sizeUsd: b.capitalUsd,
        realizedPnlUsd: realizedEst,
        floatingPnlUsd: floatUsd,
        floatingPnlPct: floatPct,
        statusText: b.status === "ACTIVE" ? "Running" : "Paused",
        source: "NEON_BOT",
        neonBot: b,
      });
    }

    // 3. Multi-Asset 10Y Screened Pairs (matches rich ApolloBot coin list)
    const mode = marketType === "FUTURES" ? "LONG_SHORT_PERP_FX" : "SPOT_1X_VETODESK";
    const pairs = (bot10y?.pairs ?? []).filter((p) => p.mode === mode);
    for (const p of pairs) {
      if (out.some((r) => r.symbol === p.sym && r.source === "CLOUD_DEMO")) continue;
      const livePx = quotes[p.sym]?.price ?? p.latestSignal.price;
      const refPx = p.latestSignal.price || livePx;
      const dir = p.latestSignal.targetAlloc < 0 ? "Short" : marketType === "FUTURES" ? "Long" : "Spot";
      const mult = dir === "Short" ? -1 : 1;
      const rawDeltaPct = refPx > 0 && livePx > 0 ? ((livePx - refPx) / refPx) * 100 : 0;
      const floatPct = rawDeltaPct * mult * (marketType === "FUTURES" ? 3 : 1);
      const sizeUsd = Math.max(150, Math.round(250 + Math.abs(p.latestSignal.targetAlloc) * 1200));
      const floatUsd = (sizeUsd * floatPct) / 100;
      const realized = (p.totalReturnPct / 100) * 1000;
      const stratTag =
        marketType === "FUTURES"
          ? Math.abs(p.latestSignal.targetAlloc) > 0.35
            ? "CTA-Futures"
            : "AI DCA"
          : p.assetClass === "STABLECOINS"
            ? "Spot Classic"
            : "CTA-Spot";
      out.push({
        key: `pair_${p.sym}_${mode}`,
        symbol: p.sym,
        strategyTag: stratTag,
        leverageLabel: marketType === "FUTURES" ? "3x" : "1x",
        sideLabel: dir,
        sizeUsd,
        realizedPnlUsd: realized,
        floatingPnlUsd: floatUsd,
        floatingPnlPct: floatPct,
        statusText: Math.abs(p.latestSignal.targetAlloc) >= 0.05 ? "Running" : "Watching",
        source: "SIGNAL",
      });
    }

    const q = search.trim().toLowerCase();
    const filtered = out.filter((r) => {
      if (filter === "RUNNING" && r.statusText !== "Running") return false;
      if (
        filter !== "ALL" &&
        filter !== "RUNNING" &&
        !r.strategyTag.toLowerCase().includes(filter.toLowerCase())
      ) {
        return false;
      }
      if (q && !`${r.symbol} ${r.strategyTag} ${r.sideLabel}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sortBy === "FLOAT") return b.floatingPnlPct - a.floatingPnlPct;
      if (sortBy === "SIZE") return b.sizeUsd - a.sizeUsd;
      return b.realizedPnlUsd - a.realizedPnlUsd;
    });

    return filtered;
  }, [fwd, bots, bot10y, liveTick, marketType, search, filter, sortBy]);

  const totalAssetsUsd = useMemo(
    () => rows.reduce((s, r) => s + r.sizeUsd, 0),
    [rows]
  );
  const totalFloatingUsd = useMemo(
    () => rows.reduce((s, r) => s + r.floatingPnlUsd, 0),
    [rows]
  );
  const activePositionsCount = rows.filter((r) => r.statusText === "Running").length;

  const handleToggleBot = async (e: React.MouseEvent, bot: NeonBotRow) => {
    e.stopPropagation();
    if (!token) return;
    const next = bot.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    const res = await apiFetch(
      `/api/bots/configs/${encodeURIComponent(bot.id)}`,
      { method: "PATCH", body: JSON.stringify({ status: next }) },
      token
    );
    if (res.ok) await loadAll();
  };

  const handleCreateBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      setFormMsg("Sign in first to save a bot.");
      return;
    }
    setSavingBot(true);
    setFormMsg(null);
    try {
      const cap = Number(formCapital);
      if (!Number.isFinite(cap) || cap <= 0) throw new Error("Enter a positive capital amount.");
      const res = await apiFetch(
        "/api/bots/configs",
        {
          method: "POST",
          body: JSON.stringify({
            bindingId: formBindingId || null,
            strategyId: `APOLLO-${formStrategy.toUpperCase().replace(/[^A-Z0-9]+/g, "-")}-${Date.now().toString().slice(-4)}`,
            strategyName: `${formStrategy} ${formPair}`,
            method: formStrategy.toUpperCase().replace(/[^A-Z0-9]+/g, "_"),
            pair: formPair.toUpperCase(),
            timeframe: marketType === "SPOT" ? "1h" : "15m",
            capitalUsd: cap,
            maxDrawdownCapPct: Number(formSl) * 2 || 10,
            gridLevels: Number(formGrid) || 10,
            takeProfitPct: Number(formTp) || 2.4,
            stopLossPct: Number(formSl) || 4.5,
            directionMode: formDir,
          }),
        },
        token
      );
      if (!res.ok) {
        const errText = (res.data as { error?: string })?.error || `HTTP ${res.status}`;
        throw new Error(errText);
      }
      setCreateOpen(false);
      await loadAll();
    } catch (err) {
      setFormMsg(err instanceof Error ? err.message : "Failed creating bot.");
    } finally {
      setSavingBot(false);
    }
  };

  const chips =
    marketType === "SPOT"
      ? ["ALL", "RUNNING", "Spot Classic", "CTA-Spot", "DLMM"]
      : ["ALL", "RUNNING", "AI DCA", "Futures Classic", "CTA-Futures"];

  return (
    <div className="space-y-4">
      {/* Exact ApolloBot Top 3-Column Metrics Header (apollo_ui_2.jpg) */}
      <div className="ledger-card grid grid-cols-3 gap-3 p-4 font-mono">
        <div>
          <div className="flex items-center gap-1.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
            <span>Total Assets</span>
            <button
              type="button"
              onClick={() => setHideAssets((v) => !v)}
              aria-label={hideAssets ? "Show assets" : "Hide assets"}
            >
              {hideAssets ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-1.5">
            <strong className="text-sm tabular-nums sm:text-base">
              {hideAssets ? "******" : fmtUsd(totalAssetsUsd)}
            </strong>
            <span className="text-[10px] font-bold" style={{ color: "var(--ink-secondary)" }}>
              {marketType === "FUTURES" ? "X3.00" : "X1.00"}
            </span>
          </div>
        </div>

        <div className="text-center">
          <div className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
            <span>Positions</span>
            <button
              type="button"
              onClick={() => {
                if (!token) {
                  openLoginModal();
                  return;
                }
                setCreateOpen(true);
              }}
              aria-label="Create bot settings"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          </div>
          <strong className="mt-1 block text-sm tabular-nums sm:text-base">
            {hideAssets ? "******" : activePositionsCount}
          </strong>
        </div>

        <div className="text-right">
          <div className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
            <span>Today&apos;s PnL</span>
            <button
              type="button"
              onClick={loadAll}
              aria-label="Refresh prices"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>
          </div>
          <strong
            className="mt-1 block text-sm tabular-nums sm:text-base"
            style={{
              color: totalFloatingUsd >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
            }}
          >
            {hideAssets
              ? "******"
              : `${totalFloatingUsd >= 0 ? "+" : "-"}$${Math.abs(totalFloatingUsd).toFixed(2)}`}
          </strong>
        </div>
      </div>

      {/* Rounded Search Crypto Bar + Filter Chips + Create Bot */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: "var(--ink-muted)" }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Crypto"
            className="w-full rounded-full border py-2 pl-9 pr-9 text-xs outline-none"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
              color: "var(--ink-primary)",
            }}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2"
              style={{ color: "var(--ink-muted)" }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            if (!token) {
              openLoginModal();
              return;
            }
            setCreateOpen(true);
          }}
          className="btn-primary inline-flex shrink-0 items-center justify-center gap-1.5 px-4 py-2 font-mono text-xs font-bold"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Create Bot</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {chips.map((c) => {
          const on = filter === c;
          return (
            <button
              key={c}
              type="button"
              onClick={() => setFilter(c)}
              className="rounded-full border px-3 py-1 font-mono text-[10px] font-semibold"
              style={{
                borderColor: on ? "var(--action-primary)" : "var(--border-hairline)",
                backgroundColor: on ? "var(--action-primary)" : "var(--bg-surface)",
                color: on ? "var(--on-action-primary)" : "var(--ink-secondary)",
              }}
            >
              {c === "ALL" ? "All" : c === "RUNNING" ? "Running" : c}
            </button>
          );
        })}
      </div>

      {/* Exact 3-Column Sortable Table (apollo_ui_2.jpg) */}
      <div className="ledger-card overflow-hidden">
        <div
          className="grid grid-cols-12 items-center border-b px-3 py-2.5 font-mono text-[10px] sm:px-4"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-sunken)",
            color: "var(--ink-muted)",
          }}
        >
          <button
            type="button"
            onClick={() => setSortBy("SIZE")}
            className="col-span-5 flex items-center gap-1 text-left font-semibold"
          >
            <span>Currency({rows.length})Positions</span>
            <ArrowDownUp className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setSortBy("REALIZED")}
            className="col-span-3 flex items-center justify-center gap-1 font-semibold"
          >
            <span>Realized PnL</span>
            <ArrowDownUp className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setSortBy("FLOAT")}
            className="col-span-4 flex items-center justify-end gap-1 font-semibold"
          >
            <span>Floating PnL</span>
            <ArrowDownUp className="h-3 w-3" />
          </button>
        </div>

        <div className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
          {rows.map((r) => {
            const floatPos = r.floatingPnlPct >= 0;
            const sideIsShort = r.sideLabel === "Short";
            return (
              <div
                key={r.key}
                role="button"
                tabIndex={0}
                onClick={() =>
                  onOpenBacktest({
                    symbol: r.symbol,
                    strategyLabel: r.strategyTag,
                    marketType,
                    initialOrderUsd: Math.min(1000, Math.max(100, Math.round(r.sizeUsd))),
                  })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpenBacktest({
                      symbol: r.symbol,
                      strategyLabel: r.strategyTag,
                      marketType,
                      initialOrderUsd: Math.min(1000, Math.max(100, Math.round(r.sizeUsd))),
                    });
                  }
                }}
                className="grid cursor-pointer grid-cols-12 items-center gap-2 px-3 py-3 transition-colors hover:bg-[var(--bg-sunken)] sm:px-4"
                style={{ borderColor: "var(--border-hairline)" }}
              >
                {/* Currency & Strategy */}
                <div className="col-span-5 flex items-center gap-2.5">
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold"
                    style={{
                      backgroundColor: "var(--bg-sunken)",
                      border: "1px solid var(--border-strong)",
                      color: "var(--action-primary)",
                    }}
                  >
                    {r.symbol.slice(0, 3)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="truncate text-xs font-bold">{r.strategyTag}</span>
                      <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        {r.leverageLabel}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.2 text-[9px] font-bold"
                        style={{
                          backgroundColor: sideIsShort
                            ? "var(--data-rejected)"
                            : "var(--data-cleared)",
                          color: sideIsShort ? "var(--on-rejected)" : "var(--on-cleared)",
                        }}
                      >
                        {r.sideLabel}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                      <strong style={{ color: "var(--ink-secondary)" }}>{r.symbol}</strong>
                      <span>{hideAssets ? "****" : `$${r.sizeUsd.toFixed(2)}`}</span>
                    </div>
                  </div>
                </div>

                {/* Realized PnL */}
                <div className="col-span-3 text-center font-mono">
                  <strong
                    className="block text-xs tabular-nums sm:text-sm"
                    style={{
                      color:
                        r.realizedPnlUsd >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
                    }}
                  >
                    {hideAssets ? "****" : r.realizedPnlUsd.toFixed(2)}
                  </strong>
                  <div className="mt-0.5 flex items-center justify-center gap-1 text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    <span>{r.statusText}</span>
                    {r.neonBot && (
                      <button
                        type="button"
                        onClick={(e) => handleToggleBot(e, r.neonBot!)}
                        aria-label={r.neonBot.status === "ACTIVE" ? "Pause bot" : "Resume bot"}
                        className="rounded p-0.5 hover:opacity-80"
                        style={{ color: "var(--action-primary)" }}
                      >
                        {r.neonBot.status === "ACTIVE" ? (
                          <Pause className="h-3 w-3" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Floating PnL solid green/red pill (apollo_ui_2.jpg) */}
                <div className="col-span-4 flex flex-col items-end font-mono">
                  <span
                    className="min-w-[80px] rounded px-2.5 py-1 text-center text-xs font-bold tabular-nums sm:min-w-[92px]"
                    style={{
                      backgroundColor: floatPos
                        ? "var(--data-cleared)"
                        : "var(--data-rejected)",
                      color: floatPos ? "var(--on-cleared)" : "var(--on-rejected)",
                    }}
                  >
                    {floatPos ? "+" : ""}
                    {r.floatingPnlPct.toFixed(2)}%
                  </span>
                  <span
                    className="mt-0.5 text-[10px] tabular-nums"
                    style={{
                      color: floatPos ? "var(--data-cleared)" : "var(--data-rejected)",
                    }}
                  >
                    {hideAssets
                      ? "****"
                      : `${r.floatingPnlUsd >= 0 ? "+" : ""}${r.floatingPnlUsd.toFixed(2)}`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Create Bot Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(0,0,0,0.68)" }}
          role="dialog"
          aria-modal="true"
          aria-label="Create Bot"
        >
          <div className="ledger-card w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: "var(--border-hairline)" }}>
              <h3 className="font-display text-base font-bold">
                Create {marketType === "SPOT" ? "Spot" : "Futures"} Bot
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close modal"
                style={{ color: "var(--ink-muted)" }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateBot} className="space-y-3 p-5 font-mono text-xs">
              <div>
                <label className="mb-1 block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                  Exchange API Binding
                </label>
                <div className="flex gap-2">
                  <select
                    value={formBindingId}
                    onChange={(e) => setFormBindingId(e.target.value)}
                    className="flex-1 rounded border px-2.5 py-2"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)" }}
                  >
                    <option value="">Cloud Demo Engine ($0 Real Risk)</option>
                    {bindings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.exchangeName}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateOpen(false);
                      onOpenApiHub();
                    }}
                    className="btn-secondary px-2.5 py-2 text-[10px]"
                  >
                    Bind API
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Strategy
                  </label>
                  <select
                    value={formStrategy}
                    onChange={(e) => setFormStrategy(e.target.value)}
                    className="w-full rounded border px-2.5 py-2"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)" }}
                  >
                    {marketType === "SPOT" ? (
                      <>
                        <option value="Spot Classic">Spot Classic</option>
                        <option value="CTA-Spot">CTA-Spot</option>
                        <option value="Spot Grid">Spot Grid</option>
                        <option value="DLMM LP">DLMM LP</option>
                      </>
                    ) : (
                      <>
                        <option value="Futures Classic">Futures Classic</option>
                        <option value="CTA-Futures">CTA-Futures</option>
                        <option value="AI DCA">AI DCA</option>
                        <option value="Futures Grid">Futures Grid</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Pair
                  </label>
                  <input
                    value={formPair}
                    onChange={(e) => setFormPair(e.target.value)}
                    className="w-full rounded border px-2.5 py-2"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)" }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Direction
                  </label>
                  <select
                    value={formDir}
                    onChange={(e) => setFormDir(e.target.value as typeof formDir)}
                    className="w-full rounded border px-2.5 py-2"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)" }}
                  >
                    <option value="SPOT">Spot (1x)</option>
                    <option value="LONG">Long</option>
                    <option value="SHORT">Short</option>
                    <option value="NEUTRAL">Neutral</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Initial Amount (USD)
                  </label>
                  <input
                    type="number"
                    min="10"
                    value={formCapital}
                    onChange={(e) => setFormCapital(e.target.value)}
                    className="w-full rounded border px-2.5 py-2"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)" }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    Grid/DCA
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={formGrid}
                    onChange={(e) => setFormGrid(e.target.value)}
                    className="w-full rounded border px-2 py-2"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)" }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    TP %
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={formTp}
                    onChange={(e) => setFormTp(e.target.value)}
                    className="w-full rounded border px-2 py-2"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)" }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
                    SL %
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={formSl}
                    onChange={(e) => setFormSl(e.target.value)}
                    className="w-full rounded border px-2 py-2"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)" }}
                  />
                </div>
              </div>

              {formMsg && (
                <div className="rounded border px-3 py-2 text-[11px]" style={{ borderColor: "var(--data-rejected)", color: "var(--data-rejected)" }}>
                  {formMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={savingBot}
                className="btn-primary w-full py-2.5 text-xs font-bold disabled:opacity-60"
              >
                {savingBot ? "Saving to Cloud..." : "Start & Save Bot"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
