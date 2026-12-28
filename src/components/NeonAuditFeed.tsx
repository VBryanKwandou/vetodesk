"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Database,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { useAppContext } from "./AppContext";

export interface NeonAuditEventRow {
  id: string;
  userId: string | null;
  eventType: string;
  actor: string;
  detail: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

const EVENT_FILTERS = [
  "ALL",
  "LOGIN_OK",
  "LOGIN_FAIL",
  "EXCHANGE_BOUND",
  "BOT_DEPLOYED",
  "BOT_STATUS_CHANGED",
] as const;

function badgeTone(eventType: string): { bg: string; color: string } {
  if (eventType.includes("FAIL") || eventType.includes("DELETE")) {
    return { bg: "var(--data-rejected-bg)", color: "var(--data-rejected)" };
  }
  if (eventType.includes("BOUND") || eventType.includes("DEPLOYED") || eventType.includes("LOGIN_OK")) {
    return { bg: "var(--data-cleared-bg)", color: "var(--data-cleared)" };
  }
  if (eventType.includes("STATUS") || eventType.includes("LOGOUT")) {
    return { bg: "var(--data-challenged-bg)", color: "var(--data-challenged)" };
  }
  return { bg: "var(--data-telemetry-bg)", color: "var(--data-telemetry)" };
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

export function NeonAuditFeed() {
  const { token } = useAppContext();
  const [events, setEvents] = useState<NeonAuditEventRow[]>([]);
  const [filter, setFilter] = useState<(typeof EVENT_FILTERS)[number]>("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEvents = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ events?: NeonAuditEventRow[]; error?: string }>(
        "/api/audit/events",
        {},
        token
      );
      if (res.ok) {
        setEvents(res.data.events ?? []);
      } else {
        setError(res.data.error || "Failed to load audit events from Neon.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const filtered = events.filter((ev) => filter === "ALL" || ev.eventType === filter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p
            className="font-mono text-[10px] font-bold uppercase tracking-widest"
            style={{ color: "var(--action-primary)" }}
          >
            APOLLOBOT LOGS &amp; AUDIT // NEON POSTGRES
          </p>
          <h2 className="mt-0.5 font-display text-xl font-bold">
            Execution &amp; Security Event Stream
          </h2>
          <p className="mt-0.5 text-xs" style={{ color: "var(--ink-muted)" }}>
            Append-only records persisted in `vetodesk_audit_events` ({events.length} latest rows).
          </p>
        </div>
        <button
          type="button"
          onClick={loadEvents}
          disabled={loading}
          className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh Logs</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {EVENT_FILTERS.map((f) => {
          const active = filter === f;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className="rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors"
              style={{
                backgroundColor: active ? "var(--action-primary)" : "var(--bg-surface)",
                color: active ? "var(--on-action-primary)" : "var(--ink-secondary)",
                border: active
                  ? "1px solid var(--action-primary)"
                  : "1px solid var(--border-hairline)",
              }}
            >
              {f}
            </button>
          );
        })}
      </div>

      {error && (
        <div
          className="rounded border px-3.5 py-2.5 font-mono text-xs"
          style={{
            backgroundColor: "var(--data-rejected-bg)",
            color: "var(--data-rejected)",
            borderColor: "var(--data-rejected)",
          }}
        >
          {error}
        </div>
      )}

      <div className="ledger-card divide-y" style={{ borderColor: "var(--border-hairline)" }}>
        {loading && events.length === 0 ? (
          <div className="p-6 text-center font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
            Loading live Neon audit events...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6 text-center font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
            No audit events match this filter.
          </div>
        ) : (
          filtered.map((ev) => {
            const tone = badgeTone(ev.eventType);
            return (
              <div
                key={ev.id}
                className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                style={{ borderColor: "var(--border-hairline)" }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase"
                      style={{ backgroundColor: tone.bg, color: tone.color }}
                    >
                      {ev.eventType}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold">
                      {ev.eventType.includes("BOT") ? (
                        <Activity className="h-3 w-3" style={{ color: "var(--action-primary)" }} />
                      ) : ev.eventType.includes("EXCHANGE") ? (
                        <Database className="h-3 w-3" style={{ color: "var(--data-telemetry)" }} />
                      ) : ev.eventType.includes("LOGIN") ? (
                        <ShieldCheck className="h-3 w-3" style={{ color: "var(--data-cleared)" }} />
                      ) : (
                        <Terminal className="h-3 w-3" style={{ color: "var(--ink-muted)" }} />
                      )}
                      <span>{ev.actor}</span>
                    </span>
                  </div>
                  <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                    {ev.detail}
                  </p>
                </div>
                <span
                  className="shrink-0 font-mono text-[10px] tabular-nums"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {fmtTime(ev.createdAt)}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
