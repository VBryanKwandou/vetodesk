"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Ban,
  CheckCircle2,
  Cpu,
  Database,
  Lock,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { useAppContext } from "@/components/AppContext";
import { apiUrl } from "@/lib/api-client";
import { applyBrowserLiveMtm, detectUrgentActionTrigger } from "@/lib/forward-test/mtm";
import type {
  ForwardTestSessionState,
  ForwardTickPoint,
} from "@/lib/forward-test/types";
import type { LiveScreenerTick } from "@/lib/screener/live-feeds";

function fmtUsd(v: number, dec = 2): string {
  if (!Number.isFinite(v)) return "-";
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  })}`;
}

function fmtSignedUsd(v: number): string {
  if (!Number.isFinite(v)) return "-";
  const sign = v > 0 ? "+" : v < 0 ? "-" : "";
  return `${sign}$${Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPx(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return "-";
  if (v >= 1000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (v >= 1) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(5)}`;
}

function fmtShortTs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 19);
  return `${d.toISOString().slice(11, 19)}Z`;
}

function ForwardEquitySvg({
  points,
  liveTailUsd,
  startingCapitalUsd,
}: {
  points: ForwardTickPoint[];
  liveTailUsd: number;
  startingCapitalUsd: number;
}) {
  const series = useMemo(() => {
    const base = points.map((p) => ({ ts: p.ts, val: p.equityUsd }));
    if (base.length === 0) {
      return [
        { ts: "", val: startingCapitalUsd },
        { ts: "LIVE", val: liveTailUsd },
      ];
    }
    return base.concat([{ ts: "LIVE", val: liveTailUsd }]);
  }, [points, liveTailUsd, startingCapitalUsd]);

  const w = 680;
  const h = 185;
  const pad = 28;
  const vals = series.map((s) => s.val).concat([startingCapitalUsd]);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const span = Math.max(50, rawMax - rawMin);
  const lo = rawMin - span * 0.18;
  const hi = rawMax + span * 0.18;
  const rng = Math.max(1, hi - lo);
  const x = (i: number) => pad + (i / Math.max(1, series.length - 1)) * (w - pad * 2);
  const y = (v: number) => h - pad - ((v - lo) / rng) * (h - pad * 2);
  const lineD = series
    .map((s, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(s.val).toFixed(1)}`)
    .join(" ");
  const areaD = `${lineD} L${x(series.length - 1).toFixed(1)},${(h - pad).toFixed(1)} L${pad},${(h - pad).toFixed(1)} Z`;
  const baselineY = y(startingCapitalUsd);
  const up = liveTailUsd >= startingCapitalUsd;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-44 w-full"
      role="img"
      aria-label="Forward test live demo equity curve"
    >
      {[0, 0.5, 1].map((t) => {
        const py = pad + t * (h - pad * 2);
        const val = hi - t * rng;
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
              {fmtUsd(val, 0)}
            </text>
          </g>
        );
      })}
      <line
        x1={pad}
        y1={baselineY}
        x2={w - pad}
        y2={baselineY}
        stroke="var(--ink-muted)"
        strokeOpacity="0.45"
        strokeDasharray="4 4"
      />
      <path
        d={areaD}
        fill={up ? "var(--data-cleared)" : "var(--data-rejected)"}
        fillOpacity="0.14"
      />
      <path
        d={lineD}
        fill="none"
        stroke={up ? "var(--data-cleared)" : "var(--data-rejected)"}
        strokeWidth="2.3"
      />
      <circle
        cx={x(series.length - 1)}
        cy={y(series[series.length - 1].val)}
        r="4"
        fill={up ? "var(--data-cleared)" : "var(--data-rejected)"}
      />
      <text
        x={pad}
        y={h - 6}
        fontSize="9.5"
        fill="currentColor"
        fillOpacity="0.55"
        fontFamily="monospace"
      >
        Baseline {fmtUsd(startingCapitalUsd, 0)}
      </text>
      <text
        x={w - pad}
        y={h - 6}
        textAnchor="end"
        fontSize="9.5"
        fill="currentColor"
        fillOpacity="0.55"
        fontFamily="monospace"
      >
        Live MTM {fmtUsd(liveTailUsd)}
      </text>
    </svg>
  );
}

export function ForwardTestSection({ liveTick }: { liveTick: LiveScreenerTick | null }) {
  const { token, user, openLoginModal } = useAppContext();
  const [session, setSession] = useState<ForwardTestSessionState | null>(null);
  const [stateSource, setStateSource] = useState<string>("static-cdn");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"TICK" | "SYNC" | "RESET" | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [watchdogArmed, setWatchdogArmed] = useState(true);
  const [lastUrgentNote, setLastUrgentNote] = useState<string>("Standing by (0 idle CF calls)");
  const lastUrgentDispatchRef = useRef<number>(0);

  const syncFromEdge = useCallback(async () => {
    setBusy("SYNC");
    try {
      const r = await fetch(apiUrl("/api/forward-test/state"), { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const json = (await r.json()) as { session?: ForwardTestSessionState; source?: string };
      if (json.session) {
        setSession(json.session);
        setStateSource(json.source || "neon-postgres");
      }
      setNotice({ tone: "ok", text: `Synced from ${json.source || "Neon Postgres"}` });
    } catch (err) {
      setNotice({
        tone: "err",
        text: err instanceof Error ? err.message : "Failed syncing forward-test state.",
      });
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        // 1. Load static snapshot first (0 CF calls, instant paint)
        const rStatic = await fetch("/data/forward-test-data.json", { cache: "no-store" });
        if (rStatic.ok && mounted) {
          const data = (await rStatic.json()) as ForwardTestSessionState;
          setSession(data);
          setStateSource("vercel-static-cdn");
        }
        // 2. Hydrate latest state from CF Edge cached Neon Postgres read
        const rEdge = await fetch(apiUrl("/api/forward-test/state"), { cache: "no-store" });
        if (rEdge.ok && mounted) {
          const json = (await rEdge.json()) as { session?: ForwardTestSessionState; source?: string };
          if (json.session) {
            setSession(json.session);
            setStateSource(json.source || "neon-postgres");
          }
        }
      } catch {
        // Keep static snapshot if edge call is temporarily unreachable
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const handleRecordLiveTick = async () => {
    if (!token) {
      setNotice({ tone: "err", text: "Operator sign-in required to persist a live tick to Neon." });
      openLoginModal();
      return;
    }
    setBusy("TICK");
    setNotice(null);
    try {
      const r = await fetch(apiUrl("/api/forward-test/tick"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
      const json = (await r.json()) as {
        session?: ForwardTestSessionState;
        newTrades?: unknown[];
        error?: string;
      };
      if (!r.ok || !json.session) throw new Error(json.error || `HTTP ${r.status}`);
      setSession(json.session);
      setStateSource("neon-postgres");
      setNotice({
        tone: "ok",
        text: `Recorded tick #${json.session.tickCount} to Neon Postgres (${json.newTrades?.length ?? 0} new ledger events).`,
      });
    } catch (err) {
      setNotice({
        tone: "err",
        text: err instanceof Error ? err.message : "Failed recording live tick.",
      });
    } finally {
      setBusy(null);
    }
  };

  const handleResetDemo = async () => {
    if (!token) {
      setNotice({ tone: "err", text: "Operator sign-in required to reset the demo session." });
      openLoginModal();
      return;
    }
    setBusy("RESET");
    setNotice(null);
    try {
      const r = await fetch(apiUrl("/api/forward-test/reset"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
      const json = (await r.json()) as { session?: ForwardTestSessionState; error?: string };
      if (!r.ok || !json.session) throw new Error(json.error || `HTTP ${r.status}`);
      setSession(json.session);
      setStateSource("neon-postgres");
      setNotice({
        tone: "ok",
        text: "Demo portfolio reset to $100,000.00 baseline. Prior audit events remain append-only.",
      });
    } catch (err) {
      setNotice({
        tone: "err",
        text: err instanceof Error ? err.message : "Failed resetting demo session.",
      });
    } finally {
      setBusy(null);
    }
  };

  const liveMtm = useMemo(() => {
    if (!session) {
      return { liveEquityUsd: 100_000, liveUnrealizedPnlUsd: 0, liveDeltaPct: 0 };
    }
    return applyBrowserLiveMtm(session, liveTick?.quotesBySym ?? {});
  }, [session, liveTick]);

  // 10s Browser Urgent Watchdog (0 CF calls on calm ticks; 45s cooldown on urgent dispatch)
  useEffect(() => {
    if (!watchdogArmed || !session || !liveTick || !token || busy !== null) return;
    const trigger = detectUrgentActionTrigger(
      session,
      liveTick.quotesBySym,
      liveTick.liveArbSpreadBps
    );
    if (!trigger.urgent || !trigger.reason) return;
    const now = Date.now();
    if (now - lastUrgentDispatchRef.current < 45_000) return;
    lastUrgentDispatchRef.current = now;
    setLastUrgentNote(`Triggered: ${trigger.reason}`);
    setBusy("TICK");
    (async () => {
      try {
        const r = await fetch(apiUrl("/api/forward-test/tick?urgent=1"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        const json = (await r.json()) as { session?: ForwardTestSessionState; error?: string };
        if (r.ok && json.session) {
          setSession(json.session);
          setStateSource("neon-postgres");
          setNotice({
            tone: "ok",
            text: `Urgent watchdog dispatched tick #${json.session.tickCount}: ${trigger.reason}`,
          });
        }
      } catch {
        // Non-blocking: 2m CF Cron remains active as backup
      } finally {
        setBusy(null);
      }
    })();
  }, [watchdogArmed, session, liveTick, token, busy]);

  if (loading && !session) {
    return (
      <div
        className="ledger-card mt-4 h-72 animate-pulse p-6"
        style={{ backgroundColor: "var(--bg-sunken)" }}
      />
    );
  }

  if (!session) {
    return (
      <div className="ledger-card mt-4 p-6 text-sm" style={{ color: "var(--data-rejected)" }}>
        Forward-test state unavailable. Run sync or record a live tick.
      </div>
    );
  }

  const macro = session.macroNews;
  const macroIsRisk = macro.phase === "SHOCK" || macro.phase === "PRE_NEWS";
  const totalNetPnl = session.realizedPnlUsd + liveMtm.liveUnrealizedPnlUsd;

  return (
    <div className="mt-4 space-y-5">
      {/* Header Banner */}
      <div
        className="ledger-card p-5"
        style={{
          borderColor: session.deskLocked ? "var(--data-rejected)" : "var(--action-primary)",
        }}
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-wider">
              <span
                className="inline-flex items-center gap-1 rounded px-2 py-0.5"
                style={{ backgroundColor: "var(--data-cleared-bg)", color: "var(--data-cleared)" }}
              >
                <ShieldCheck className="h-3 w-3" />
                DEMO PAPER LIVE MARKET ($0 REAL RISK)
              </span>
              <span
                className="inline-flex items-center gap-1 rounded px-2 py-0.5"
                style={{
                  backgroundColor: macroIsRisk
                    ? "var(--data-challenged-bg)"
                    : "var(--data-telemetry-bg)",
                  color: macroIsRisk ? "var(--data-challenged)" : "var(--data-telemetry)",
                }}
              >
                <Activity className="h-3 w-3" />
                MACRO SHIELD: {macro.phase}
                {macro.eventType ? ` (${macro.eventType} ${macro.spreadMultiplier}x)` : ""}
              </span>
              <span className="ledger-sunken inline-flex items-center gap-1 px-2 py-0.5">
                <Database className="h-3 w-3" />
                Source: {stateSource}
              </span>
            </div>
            <h2 className="mt-2 text-xl font-bold">
              Real-Time Forward Test — 5 Tier-1 Passed Bots vs 3 Vetoed Groups
            </h2>
            <p className="mt-1 max-w-3xl text-xs" style={{ color: "var(--ink-secondary)" }}>
              Live multi-venue feeds ({session.activeSources.join(", ") || "OKX, Kraken, Hyperliquid, Jupiter, Meteora DLMM"})
              with dynamic spread, range-proportional slippage, 6 bps taker fee, and 6-agent veto
              governance. No exchange login or real funds required for Stage 1.
              {macro.nextEventType && macro.nextEventIsoDate
                ? ` Next macro event: ${macro.nextEventType} ${macro.nextEventIsoDate.slice(0, 16).replace("T", " ")} UTC.`
                : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleRecordLiveTick}
              className="btn-primary inline-flex items-center gap-1.5 px-3 py-2 font-mono text-xs disabled:opacity-60"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{busy === "TICK" ? "Recording..." : "Record Live Tick to Neon"}</span>
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={syncFromEdge}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 font-mono text-xs disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy === "SYNC" ? "animate-spin" : ""}`} />
              <span>Sync Neon</span>
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleResetDemo}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 font-mono text-xs disabled:opacity-60"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset $100k</span>
            </button>
          </div>
        </div>

        {notice && (
          <div
            className="mt-3 rounded border px-3 py-2 font-mono text-[11px]"
            style={{
              borderColor: notice.tone === "ok" ? "var(--data-cleared)" : "var(--data-rejected)",
              backgroundColor:
                notice.tone === "ok" ? "var(--data-cleared-bg)" : "var(--data-rejected-bg)",
              color: notice.tone === "ok" ? "var(--data-cleared)" : "var(--data-rejected)",
            }}
          >
            {notice.text}
          </div>
        )}

        {session.deskLocked && (
          <div
            className="mt-3 flex items-center gap-2 rounded border px-3 py-2 font-mono text-xs font-bold"
            style={{
              borderColor: "var(--data-rejected)",
              backgroundColor: "var(--data-rejected-bg)",
              color: "var(--data-rejected)",
            }}
          >
            <ShieldAlert className="h-4 w-4" />
            <span>DESK LOCKED: {session.lockReason}</span>
          </div>
        )}
      </div>

      {/* Clean ApolloBot-Style Cloud Server & API Strip */}
      <div className="grid gap-3 md:grid-cols-3">
        <div
          className="ledger-card p-3.5"
          style={{ borderColor: "var(--data-cleared)" }}
        >
          <div className="flex items-center justify-between font-mono text-[10px] font-bold">
            <span style={{ color: "var(--data-cleared)" }}>CLOUD DEMO · ACTIVE</span>
            <CheckCircle2 className="h-3.5 w-3.5" style={{ color: "var(--data-cleared)" }} />
          </div>
          <p className="mt-1 text-xs font-semibold">Cloud Demo Mode ($0 Real Risk)</p>
          <p className="mt-0.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
            0 login exchange, $0 uang asli. Harga &amp; candle real-time, slippage dinamis, dan buku besar Neon.
          </p>
        </div>

        <div className="ledger-card p-3.5">
          <div className="flex items-center justify-between font-mono text-[10px] font-bold">
            <span style={{ color: "var(--data-telemetry)" }}>API VAULT · 26 VENUES</span>
            <Database className="h-3.5 w-3.5" style={{ color: "var(--data-telemetry)" }} />
          </div>
          <p className="mt-1 text-xs font-semibold">Exchange API Vault (Withdraw OFF)</p>
          <p className="mt-0.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
            Bind OKX, Bybit, Bitget, Gate.io, KuCoin, MEXC, BingX, HTX, CoinW, Pintu Pro &amp; DEX terenkripsi AES-256.
          </p>
        </div>

        <div className="ledger-card p-3.5">
          <div className="flex items-center justify-between font-mono text-[10px] font-bold">
            <span style={{ color: "var(--data-cleared)" }}>7x24 CLOUD · WAIVED</span>
            <Lock className="h-3.5 w-3.5" style={{ color: "var(--data-cleared)" }} />
          </div>
          <p className="mt-1 text-xs font-semibold">7x24 Cloud Execution (&lt;= 1% CF Quota)</p>
          <p className="mt-0.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
            Gas fee $0.00 (Waived). Cron cloud tiap 2 menit (0.72%/hari), 0.000s Vercel CPU, 0 KV writes.
          </p>
        </div>
      </div>

      {/* 7x24 Cloud Trading Server & Gas Quota Strip */}
      <div className="ledger-card p-4 font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--border-hairline)" }}>
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider">
            <Cpu className="h-3.5 w-3.5" style={{ color: "var(--data-cleared)" }} />
            <span>7x24 Cloud Trading Server &amp; Gas Quota (Strict &lt;= 1.00% CF)</span>
          </div>
          <button
            type="button"
            onClick={() => setWatchdogArmed((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-[10px] font-bold"
            style={{
              borderColor: watchdogArmed ? "var(--data-cleared)" : "var(--border-strong)",
              backgroundColor: watchdogArmed ? "var(--data-cleared-bg)" : "var(--bg-surface)",
              color: watchdogArmed ? "var(--data-cleared)" : "var(--ink-muted)",
            }}
          >
            <Radio className="h-3 w-3" />
            <span>10s Urgent Watchdog: {watchdogArmed ? "AUTO-ARMED" : "PAUSED"}</span>
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2.5 text-[11px] sm:grid-cols-3 lg:grid-cols-6">
          <div className="ledger-sunken px-3 py-2">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>CF CRON SCHEDULE</span>
            <strong>{session.computeBudget?.cronSchedule ?? "*/2 * * * *"}</strong>
            <span className="block text-[9px]" style={{ color: "var(--data-cleared)" }}>720/day (0.72%)</span>
          </div>
          <div className="ledger-sunken px-3 py-2">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>DAILY CF QUOTA USED</span>
            <strong
              style={{
                color:
                  (session.computeBudget?.cfComputeUsagePct ?? 0) <= 1.0
                    ? "var(--data-cleared)"
                    : "var(--data-rejected)",
              }}
            >
              {(session.computeBudget?.cfComputeUsagePct ?? 0).toFixed(4)}%
            </strong>
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
              {session.computeBudget?.dailyWorkerCalls ?? 0} / 100,000 req
            </span>
          </div>
          <div className="ledger-sunken px-3 py-2">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>TICK CPU (AVG / LAST)</span>
            <strong>
              {(session.computeBudget?.avgTickCpuMs ?? 0).toFixed(2)}ms / {(session.computeBudget?.lastTickCpuMs ?? 0).toFixed(2)}ms
            </strong>
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
              Max {(session.computeBudget?.maxTickCpuMs ?? 0).toFixed(2)}ms / 10ms cap
            </span>
          </div>
          <div className="ledger-sunken px-3 py-2">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>FAST O(1) / DEEP SYNC</span>
            <strong>
              {session.computeBudget?.fastPathTicks ?? 0} / {session.computeBudget?.deepSyncTicks ?? 0}
            </strong>
            <span className="block text-[9px]" style={{ color: "var(--data-telemetry)" }}>
              Last: {session.computeBudget?.lastFetchMode ?? "DEEP_SYNC"}
            </span>
          </div>
          <div className="ledger-sunken px-3 py-2">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>KV WRITES / VERCEL</span>
            <strong style={{ color: "var(--data-cleared)" }}>0 / 0.000s</strong>
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
              100% Neon persistence
            </span>
          </div>
          <div className="ledger-sunken px-3 py-2">
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>WATCHDOG STATUS</span>
            <strong className="block truncate text-[10px]">{lastUrgentNote}</strong>
            <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
              Trigger: {session.computeBudget?.lastTriggerSource ?? "LOCAL_DAEMON"}
            </span>
          </div>
        </div>
      </div>

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 font-mono">
        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
            LIVE DEMO EQUITY
          </span>
          <strong className="mt-1 block text-lg tabular-nums">
            {fmtUsd(liveMtm.liveEquityUsd)}
          </strong>
          <span
            className="text-[10px]"
            style={{
              color: liveMtm.liveDeltaPct >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
            }}
          >
            {liveMtm.liveDeltaPct >= 0 ? "+" : ""}
            {liveMtm.liveDeltaPct.toFixed(3)}% vs $100k
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
            REALIZED / UNREALIZED
          </span>
          <strong
            className="mt-1 block text-lg tabular-nums"
            style={{
              color: totalNetPnl >= 0 ? "var(--data-cleared)" : "var(--data-rejected)",
            }}
          >
            {fmtSignedUsd(totalNetPnl)}
          </strong>
          <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
            R {fmtSignedUsd(session.realizedPnlUsd)} · U {fmtSignedUsd(liveMtm.liveUnrealizedPnlUsd)}
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
            MAX DD vs -1.5% LOCK
          </span>
          <strong
            className="mt-1 block text-lg tabular-nums"
            style={{ color: "var(--data-telemetry)" }}
          >
            {session.maxDrawdownPct.toFixed(2)}%
          </strong>
          <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
            Status: {session.deskLocked ? "LOCKED" : "WITHIN LIMIT"}
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
            PROMOTED / VETOED
          </span>
          <strong className="mt-1 block text-lg tabular-nums">
            <span style={{ color: "var(--data-cleared)" }}>{session.candidates.length}</span>
            {" / "}
            <span style={{ color: "var(--data-rejected)" }}>{session.vetoedGroups.length}</span>
          </strong>
          <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
            5 Active · 3 Blocked ($0)
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
            OPEN EXPOSURE / CAP
          </span>
          <strong className="mt-1 block text-lg tabular-nums">
            {session.openExposurePct.toFixed(1)}%
          </strong>
          <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
            {fmtUsd(session.openExposureUsd, 0)} (15% spot + LP)
          </span>
        </div>

        <div className="ledger-card p-3.5">
          <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
            TICKS / PROOF HASH
          </span>
          <strong className="mt-1 block text-lg tabular-nums">
            #{session.tickCount}
          </strong>
          <span className="block truncate text-[10px]" style={{ color: "var(--ink-muted)" }}>
            SHA {session.proofHash.slice(0, 12)}...
          </span>
        </div>
      </div>

      {/* Live Demo Equity Curve + Solana Arb Telemetry */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="ledger-card p-5 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
              <h3 className="text-sm font-bold">Live Forward-Test Equity Curve ($100,000 Demo)</h3>
            </div>
            <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
              Last persisted tick: {fmtShortTs(session.lastTickAt)} · Browser MTM: 0 CF calls
            </span>
          </div>
          <div className="mt-2">
            <ForwardEquitySvg
              points={session.equityCurve}
              liveTailUsd={liveMtm.liveEquityUsd}
              startingCapitalUsd={session.startingCapitalUsd}
            />
          </div>
        </div>

        <div className="ledger-card p-5 lg:col-span-4 font-mono">
          <h3 className="text-xs font-bold uppercase tracking-wider">
            FT-05 Live Solana Venue Telemetry
          </h3>
          <div className="mt-3 space-y-2 text-[11px]">
            <div className="ledger-sunken flex items-center justify-between px-3 py-2">
              <span style={{ color: "var(--ink-muted)" }}>Raw SOL Arb Spread</span>
              <strong>{session.solArbSnapshot.rawSolArbBps.toFixed(2)} bps</strong>
            </div>
            <div className="ledger-sunken flex items-center justify-between px-3 py-2">
              <span style={{ color: "var(--ink-muted)" }}>Net Spread (After Fee+Slip)</span>
              <strong
                style={{
                  color: session.solArbSnapshot.actionable
                    ? "var(--data-cleared)"
                    : "var(--ink-secondary)",
                }}
              >
                {session.solArbSnapshot.netArbBps.toFixed(2)} bps
              </strong>
            </div>
            <div className="ledger-sunken flex items-center justify-between px-3 py-2">
              <span style={{ color: "var(--ink-muted)" }}>Best Route</span>
              <strong className="truncate pl-2">
                {session.solArbSnapshot.arbBuyVenue && session.solArbSnapshot.arbSellVenue
                  ? `${session.solArbSnapshot.arbBuyVenue} -> ${session.solArbSnapshot.arbSellVenue}`
                  : "-"}
              </strong>
            </div>
            {session.meteoraSnapshot && (
              <>
                <div className="ledger-sunken flex items-center justify-between px-3 py-2">
                  <span style={{ color: "var(--ink-muted)" }}>Meteora SOL-USDC APR</span>
                  <strong style={{ color: "var(--data-cleared)" }}>
                    {session.meteoraSnapshot.aprPct.toFixed(1)}%
                  </strong>
                </div>
                <div className="ledger-sunken flex items-center justify-between px-3 py-2">
                  <span style={{ color: "var(--ink-muted)" }}>Pool TVL / Base Fee</span>
                  <strong>
                    ${(session.meteoraSnapshot.tvlUsd / 1e6).toFixed(2)}M · {session.meteoraSnapshot.feeBps} bps
                  </strong>
                </div>
              </>
            )}
          </div>
          {!user && (
            <p className="mt-3 text-[10px]" style={{ color: "var(--ink-muted)" }}>
              Sign in as operator to persist new ticks or reset demo state.
            </p>
          )}
        </div>
      </div>

      {/* Table 1: 5 Tier-1 Promoted Forward-Test Bots */}
      <div className="ledger-card overflow-hidden">
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
            <h3 className="text-sm font-bold">
              Promoted Tier-1 Forward-Test Bots (5 Active — $100,000 Demo Allocation)
            </h3>
          </div>
          <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            1x Spot / Paper LP · Adversarial Guards Active
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left font-mono text-[11px]">
            <thead>
              <tr
                className="border-b text-[10px] uppercase tracking-wider"
                style={{
                  borderColor: "var(--border-hairline)",
                  color: "var(--ink-muted)",
                  backgroundColor: "var(--bg-sunken)",
                }}
              >
                <th className="px-4 py-2.5">Bot / Method</th>
                <th className="px-3 py-2.5 text-right">Alloc</th>
                <th className="px-3 py-2.5 text-right">Live Price</th>
                <th className="px-3 py-2.5 text-right">Spread</th>
                <th className="px-3 py-2.5">Signal / Position</th>
                <th className="px-3 py-2.5 text-right">Entry</th>
                <th className="px-3 py-2.5 text-right">Realized / uPnL</th>
                <th className="px-3 py-2.5">Guard / 6-Gate</th>
                <th className="px-4 py-2.5 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
              {session.candidates.map((c) => {
                const liveQ =
                  c.position && c.position.direction === "LONG"
                    ? liveTick?.quotesBySym[c.position.symbol]?.price
                    : liveTick?.quotesBySym[c.spec.symbols[0]]?.price;
                const displayPx = liveQ && liveQ > 0 ? liveQ : c.lastPrice;
                const uPnl =
                  c.position && c.position.direction === "LONG" && liveQ && liveQ > 0
                    ? (liveQ - c.position.entryPrice) * c.position.units
                    : c.unrealizedPnlUsd;
                const rowTone =
                  c.realizedPnlUsd + uPnl >= 0 ? "var(--data-cleared)" : "var(--data-rejected)";
                const statusBg =
                  c.status === "ACTIVE"
                    ? "var(--data-cleared-bg)"
                    : c.status === "SHIELDED"
                      ? "var(--data-challenged-bg)"
                      : "var(--data-rejected-bg)";
                const statusColor =
                  c.status === "ACTIVE"
                    ? "var(--data-cleared)"
                    : c.status === "SHIELDED"
                      ? "var(--data-challenged)"
                      : "var(--data-rejected)";
                return (
                  <tr key={c.spec.id} style={{ borderColor: "var(--border-hairline)" }}>
                    <td className="px-4 py-3">
                      <div className="font-sans text-xs font-semibold">
                        {c.spec.id} · {c.spec.name}
                      </div>
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        {c.spec.symbols.join("/")} · {c.spec.timeframe} · BT +{c.spec.backtestReturnPct}% (SR {c.spec.backtestSharpe})
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {fmtUsd(c.spec.allocatedUsd, 0)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{fmtPx(displayPx)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {c.lastSpreadBps.toFixed(2)} bps
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-semibold">{c.signal}</div>
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        {c.position
                          ? `${c.position.direction} ${c.position.symbol} (${fmtUsd(c.position.sizeUsd, 0)})`
                          : "FLAT ($0 in market)"}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {c.position ? fmtPx(c.position.entryPrice) : "-"}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums" style={{ color: rowTone }}>
                      <div>{fmtSignedUsd(c.realizedPnlUsd)}</div>
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        uPnL {fmtSignedUsd(uPnl)}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-1">
                        <span>{c.guardAction}</span>
                        {c.trailingStopActive && (
                          <span
                            className="rounded px-1 py-0.5 text-[9px] font-bold"
                            style={{ backgroundColor: "var(--data-cleared-bg)", color: "var(--data-cleared)" }}
                          >
                            TRAIL
                          </span>
                        )}
                      </div>
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        {c.sixGateOutcome} · G:{c.guardsTriggeredCount}
                        {typeof c.garchAnnVolPct === "number" && c.garchAnnVolPct > 0
                          ? ` · Vol ${c.garchAnnVolPct.toFixed(0)}% (x${(c.volScalar ?? 1).toFixed(2)})`
                          : ""}
                        {typeof c.kalmanVelocityPct === "number"
                          ? ` · Kv ${c.kalmanVelocityPct >= 0 ? "+" : ""}${c.kalmanVelocityPct.toFixed(3)}%`
                          : ""}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span
                        className="rounded px-2 py-0.5 text-[10px] font-bold"
                        style={{ backgroundColor: statusBg, color: statusColor }}
                      >
                        {c.status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Table 2: 3 Vetoed Groups ($0 Blocked) */}
      <div className="ledger-card overflow-hidden">
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="flex items-center gap-2">
            <Ban className="h-4 w-4" style={{ color: "var(--data-rejected)" }} />
            <h3 className="text-sm font-bold">
              Vetoed Strategy Groups (3 Blocked — $0 Allocation)
            </h3>
          </div>
          <span className="font-mono text-[10px]" style={{ color: "var(--data-rejected)" }}>
            STRICTLY EXCLUDED FROM FORWARD TESTING
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left font-mono text-[11px]">
            <thead>
              <tr
                className="border-b text-[10px] uppercase tracking-wider"
                style={{
                  borderColor: "var(--border-hairline)",
                  color: "var(--ink-muted)",
                  backgroundColor: "var(--bg-sunken)",
                }}
              >
                <th className="px-4 py-2.5">Veto Group</th>
                <th className="px-3 py-2.5 text-right">Alloc</th>
                <th className="px-3 py-2.5">Empirical Backtest Evidence</th>
                <th className="px-3 py-2.5">Required Redesign</th>
                <th className="px-4 py-2.5 text-center">Gate</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
              {session.vetoedGroups.map((v) => (
                <tr key={v.id} style={{ borderColor: "var(--border-hairline)" }}>
                  <td className="px-4 py-3">
                    <div className="font-sans text-xs font-semibold">
                      {v.id} · {v.name}
                    </div>
                    <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                      {v.symbols.join("/")} · {v.timeframe}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums" style={{ color: "var(--data-rejected)" }}>
                    $0
                  </td>
                  <td className="px-3 py-3 font-sans text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                    {v.backtestEvidence}
                  </td>
                  <td className="px-3 py-3 font-sans text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    {v.requiredRedesign}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span
                      className="rounded px-2 py-0.5 text-[10px] font-bold"
                      style={{
                        backgroundColor: "var(--data-rejected-bg)",
                        color: "var(--data-rejected)",
                      }}
                    >
                      {v.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Table 3: Append-Only Forward-Test Execution & Guard Ledger */}
      <div className="ledger-card overflow-hidden">
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4" style={{ color: "var(--data-telemetry)" }} />
            <h3 className="text-sm font-bold">
              Append-Only Neon Forward-Test Ledger ({session.recentTrades.length} Events)
            </h3>
          </div>
          <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            SHA-256 Verified · Realistic Bid/Ask + Dynamic Slippage
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left font-mono text-[11px]">
            <thead>
              <tr
                className="border-b text-[10px] uppercase tracking-wider"
                style={{
                  borderColor: "var(--border-hairline)",
                  color: "var(--ink-muted)",
                  backgroundColor: "var(--bg-sunken)",
                }}
              >
                <th className="px-4 py-2.5">UTC</th>
                <th className="px-3 py-2.5">Bot / Pair</th>
                <th className="px-3 py-2.5">Action</th>
                <th className="px-3 py-2.5 text-right">Mid / Exec</th>
                <th className="px-3 py-2.5 text-right">Size</th>
                <th className="px-3 py-2.5 text-right">Sprd / Slip / Fee</th>
                <th className="px-3 py-2.5 text-right">PnL</th>
                <th className="px-3 py-2.5">Reason / Guard</th>
                <th className="px-4 py-2.5 text-right">Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
              {session.recentTrades.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-6 text-center text-xs"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    No trade or guard events recorded yet. All bots are watching live markets cleanly.
                  </td>
                </tr>
              ) : (
                session.recentTrades.slice(0, 25).map((tr) => (
                  <tr key={tr.id} style={{ borderColor: "var(--border-hairline)" }}>
                    <td className="px-4 py-2.5 whitespace-nowrap" style={{ color: "var(--ink-muted)" }}>
                      {fmtShortTs(tr.ts)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-semibold">
                      {tr.candidateId} · {tr.symbol}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor:
                            tr.action === "GUARD_BLOCK" || tr.action === "DESK_LOCKED"
                              ? "var(--data-challenged-bg)"
                              : "var(--data-telemetry-bg)",
                          color:
                            tr.action === "GUARD_BLOCK" || tr.action === "DESK_LOCKED"
                              ? "var(--data-challenged)"
                              : "var(--data-telemetry)",
                        }}
                      >
                        {tr.action}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                      {fmtPx(tr.price)} / {tr.execPrice > 0 ? fmtPx(tr.execPrice) : "-"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {tr.sizeUsd > 0 ? fmtUsd(tr.sizeUsd, 0) : "-"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                      {tr.spreadBps.toFixed(1)} / {tr.slippageBps.toFixed(1)} bps · ${tr.feeUsd.toFixed(2)}
                    </td>
                    <td
                      className="px-3 py-2.5 text-right tabular-nums"
                      style={{
                        color:
                          tr.pnlUsd > 0
                            ? "var(--data-cleared)"
                            : tr.pnlUsd < 0
                              ? "var(--data-rejected)"
                              : "var(--ink-muted)",
                      }}
                    >
                      {tr.pnlUsd !== 0 ? fmtSignedUsd(tr.pnlUsd) : "$0.00"}
                    </td>
                    <td className="px-3 py-2.5 font-sans text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                      {tr.reason}
                    </td>
                    <td className="px-4 py-2.5 text-right" style={{ color: "var(--ink-muted)" }}>
                      {tr.auditHash.slice(0, 8)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
