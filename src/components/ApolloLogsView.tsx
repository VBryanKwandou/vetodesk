"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { DollarSign, Play, RefreshCw } from "lucide-react";
import { useAppContext } from "@/components/AppContext";
import { apiFetch, apiUrl } from "@/lib/api-client";
import type { ForwardTestSessionState, ForwardTradeRecord } from "@/lib/forward-test/types";

interface AuditEventRow {
  id: string;
  eventType: string;
  actor: string;
  detail: string;
  createdAt: string;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 19);
  return d.toLocaleString("en-US", {
    month: "numeric",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function actionLabel(t: ForwardTradeRecord): { text: string; isBuy: boolean } {
  switch (t.action) {
    case "OPEN_LONG":
      return { text: "Buy Long*1x", isBuy: true };
    case "SCALE_IN":
      return { text: "Averaging Long*1x", isBuy: true };
    case "OPEN_LP":
      return { text: "Open DLMM LP", isBuy: true };
    case "ARB_FILL":
      return { text: "Cross-Venue Arb Fill", isBuy: true };
    case "CLOSE_LONG":
      return { text: "Close Long*1x", isBuy: false };
    case "TRAIL_STOP":
      return { text: "Trail Stop Ratchet", isBuy: false };
    case "REBALANCE_LP":
      return { text: "Rebalance DLMM LP", isBuy: true };
    case "GUARD_BLOCK":
      return { text: "Risk Shield Hold", isBuy: false };
    case "OUTLIER_REJECTED":
      return { text: "Outlier Filtered", isBuy: false };
    default:
      return { text: t.action, isBuy: t.pnlUsd >= 0 };
  }
}

export function ApolloLogsView() {
  const { token, openLoginModal } = useAppContext();
  const [filter, setFilter] = useState<"ALL" | "SPOT_LP" | "ARB" | "ACCOUNT">("ALL");
  const [trades, setTrades] = useState<ForwardTradeRecord[]>([]);
  const [events, setEvents] = useState<AuditEventRow[]>([]);
  const [busy, setBusy] = useState<"REFRESH" | "TICK" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setBusy("REFRESH");
    try {
      const fRes = await fetch(apiUrl("/api/forward-test/state"), { cache: "no-store" });
      if (fRes.ok) {
        const j = (await fRes.json()) as { session?: ForwardTestSessionState };
        if (j.session?.recentTrades) setTrades(j.session.recentTrades);
      }
      if (token) {
        const aRes = await apiFetch<{ events?: AuditEventRow[] }>("/api/audit/events", {}, token);
        if (aRes.ok && aRes.data.events) setEvents(aRes.data.events);
      }
    } finally {
      setBusy(null);
    }
  }, [token]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const handleLiveTick = async () => {
    if (!token) {
      setNotice("Sign in first to record a live cloud tick.");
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
      const j = (await r.json()) as { session?: ForwardTestSessionState; error?: string };
      if (!r.ok || !j.session) throw new Error(j.error || `HTTP ${r.status}`);
      setNotice(`Tick #${j.session.tickCount} recorded ($${j.session.equityUsd.toFixed(2)}).`);
      await loadLogs();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Failed recording tick.");
    } finally {
      setBusy(null);
    }
  };

  const filteredTrades = useMemo(() => {
    if (filter === "SPOT_LP") {
      return trades.filter((t) => t.action === "OPEN_LONG" || t.action === "CLOSE_LONG" || t.action === "OPEN_LP" || t.action === "REBALANCE_LP");
    }
    if (filter === "ARB") {
      return trades.filter((t) => t.action === "ARB_FILL" || t.action === "TRAIL_STOP" || t.action === "SCALE_IN");
    }
    return trades;
  }, [trades, filter]);

  return (
    <div className="space-y-4">
      {/* Exact ApolloBot Top Notice Banner (apollo_ui_3.jpg) */}
      <div className="ledger-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-2.5 text-xs">
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
            style={{ backgroundColor: "var(--action-primary)", color: "var(--on-action-primary)" }}
          >
            <DollarSign className="h-4 w-4" />
          </span>
          <span style={{ color: "var(--ink-secondary)" }}>
            Pay attention to trading records and optimize your strategy.
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleLiveTick}
            className="btn-primary inline-flex items-center gap-1 px-3 py-1.5 font-mono text-[11px] font-bold disabled:opacity-60"
          >
            <Play className="h-3 w-3" />
            <span>{busy === "TICK" ? "Recording..." : "Record Live Tick"}</span>
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={loadLogs}
            className="btn-secondary inline-flex items-center gap-1 px-3 py-1.5 font-mono text-[11px]"
          >
            <RefreshCw className={`h-3 w-3 ${busy === "REFRESH" ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="ledger-sunken px-3 py-2 font-mono text-[11px]" style={{ color: "var(--data-cleared)" }}>
          {notice}
        </div>
      )}

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {[
          { id: "ALL", label: "All Records" },
          { id: "SPOT_LP", label: "Spot & LP" },
          { id: "ARB", label: "Futures & Arb" },
          { id: "ACCOUNT", label: "API & Account" },
        ].map((item) => {
          const on = filter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id as typeof filter)}
              className="rounded-full border px-3 py-1 font-mono text-[11px] font-semibold"
              style={{
                borderColor: on ? "var(--action-primary)" : "var(--border-hairline)",
                backgroundColor: on ? "var(--action-primary)" : "var(--bg-surface)",
                color: on ? "var(--on-action-primary)" : "var(--ink-secondary)",
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Exact ApolloBot Vertical Card Records (apollo_ui_3.jpg) */}
      {filter === "ACCOUNT" ? (
        <div className="ledger-card divide-y" style={{ borderColor: "var(--border-hairline)" }}>
          {events.length === 0 ? (
            <p className="px-4 py-6 text-center font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
              No account or API events found.
            </p>
          ) : (
            events.map((ev) => (
              <div key={ev.id} className="px-4 py-3 font-mono text-xs" style={{ borderColor: "var(--border-hairline)" }}>
                <div className="flex items-center justify-between gap-2">
                  <strong style={{ color: "var(--action-primary)" }}>{ev.eventType}</strong>
                  <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    {fmtTime(ev.createdAt)}
                  </span>
                </div>
                <p className="mt-1 font-sans text-xs" style={{ color: "var(--ink-secondary)" }}>
                  {ev.detail}
                </p>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="ledger-card divide-y" style={{ borderColor: "var(--border-hairline)" }}>
          {filteredTrades.length === 0 ? (
            <p className="px-4 py-6 text-center font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
              No execution records yet. Click Record Live Tick to refresh live prices.
            </p>
          ) : (
            filteredTrades.map((t) => {
              const info = actionLabel(t);
              const qty = t.price > 0 && t.sizeUsd > 0 ? t.sizeUsd / t.price : 0;
              return (
                <div key={t.id} className="px-4 py-3.5" style={{ borderColor: "var(--border-hairline)" }}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-[9px] font-bold"
                        style={{
                          backgroundColor: "var(--bg-sunken)",
                          border: "1px solid var(--border-strong)",
                          color: "var(--action-primary)",
                        }}
                      >
                        {t.symbol.slice(0, 3)}
                      </span>
                      <span className="font-display text-sm font-bold">
                        {t.symbol} {t.candidateId}
                      </span>
                    </div>
                    <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                      {fmtTime(t.ts)}
                    </span>
                  </div>

                  <div className="mt-2.5 grid grid-cols-2 gap-3 font-mono text-xs">
                    <div className="space-y-1">
                      <div>
                        <span style={{ color: "var(--ink-muted)" }}>Buy/Sell: </span>
                        <strong
                          style={{
                            color: info.isBuy ? "var(--data-cleared)" : "var(--data-rejected)",
                          }}
                        >
                          {info.text}
                        </strong>
                      </div>
                      <div>
                        <span style={{ color: "var(--ink-muted)" }}>Volume: </span>
                        <strong>{qty > 0 ? qty.toFixed(4) : "0"}</strong>
                      </div>
                      <div>
                        <span style={{ color: "var(--ink-muted)" }}>Price: </span>
                        <strong>
                          {t.execPrice > 0
                            ? `${t.execPrice.toFixed(t.execPrice >= 100 ? 2 : 5)} USDT`
                            : t.price > 0
                              ? `${t.price.toFixed(t.price >= 100 ? 2 : 5)} USDT`
                              : "-"}
                        </strong>
                      </div>
                    </div>

                    <div className="space-y-1 text-right tabular-nums">
                      <div>
                        <span style={{ color: "var(--ink-muted)" }}>PnL: </span>
                        <strong
                          style={{
                            color:
                              t.pnlUsd > 0
                                ? "var(--data-cleared)"
                                : t.pnlUsd < 0
                                  ? "var(--data-rejected)"
                                  : "var(--ink-primary)",
                          }}
                        >
                          {t.pnlUsd > 0 ? "+" : ""}
                          {t.pnlUsd.toFixed(2)} USDT
                        </strong>
                      </div>
                      <div>
                        <span style={{ color: "var(--ink-muted)" }}>Fees: </span>
                        <strong>{t.feeUsd.toFixed(3)} USDT</strong>
                      </div>
                      <div>
                        <span style={{ color: "var(--ink-muted)" }}>Vol: </span>
                        <strong>{t.sizeUsd.toFixed(2)} USDT</strong>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
