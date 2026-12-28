"use client";

import React from "react";
import Link from "next/link";
import {
  Activity,
  Database,
  Globe,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Terminal,
  User,
} from "lucide-react";
import { useAppContext } from "./AppContext";
import type { LanguageCode } from "@/lib/i18n";

export function OperatorAccountPanel({
  onJumpToExchanges,
}: {
  onJumpToExchanges?: () => void;
}) {
  const {
    user,
    neonHealth,
    refreshNeonHealth,
    theme,
    toggleTheme,
    lang,
    setLang,
    logout,
  } = useAppContext();

  return (
    <div className="space-y-6">
      {/* Profile Hero Card */}
      <div className="ledger-card flex flex-wrap items-center justify-between gap-4 p-6">
        <div className="flex items-center gap-4">
          <div
            className="flex h-14 w-14 items-center justify-center rounded-full border"
            style={{
              backgroundColor: "var(--bg-sunken)",
              borderColor: "var(--action-primary)",
              color: "var(--action-primary)",
            }}
          >
            <User className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl font-bold">{user?.username ?? "Operator"}</h2>
              <span
                className="rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase"
                style={{
                  backgroundColor: "var(--data-cleared-bg)",
                  color: "var(--data-cleared)",
                }}
              >
                {user?.role ?? "CHIEF_OPERATOR"}
              </span>
            </div>
            <p className="mt-0.5 font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
              Account ID: {user?.id ?? "-"} · Last login:{" "}
              {user?.lastLoginAt ? new Date(user.lastLoginAt).toUTCString() : "Active session"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={logout}
          className="inline-flex items-center gap-1.5 rounded border px-4 py-2 font-mono text-xs font-semibold transition-colors"
          style={{
            borderColor: "var(--data-rejected)",
            backgroundColor: "var(--data-rejected-bg)",
            color: "var(--data-rejected)",
          }}
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sign Out</span>
        </button>
      </div>

      {/* Infrastructure Health Grid */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="ledger-card p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
              <h3 className="font-display text-base font-bold">Neon PostgreSQL Database</h3>
            </div>
            <button
              type="button"
              onClick={refreshNeonHealth}
              aria-label="Refresh Neon health"
              className="btn-secondary inline-flex items-center gap-1 px-2 py-1 font-mono text-[10px]"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Ping</span>
            </button>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs">
            <div className="ledger-sunken p-3">
              <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                STATUS / DB
              </span>
              <strong style={{ color: neonHealth.neonConnected ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                {neonHealth.neonConnected ? `LIVE · ${neonHealth.dbName}` : "OFFLINE"}
              </strong>
            </div>
            <div className="ledger-sunken p-3">
              <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                EDGE LATENCY
              </span>
              <strong>{neonHealth.latencyMs !== null ? `${neonHealth.latencyMs} ms` : "-"}</strong>
            </div>
            <div className="ledger-sunken p-3">
              <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                EXCHANGE BINDINGS
              </span>
              <strong>{neonHealth.tables?.exchangeBindings ?? 0}</strong>
            </div>
            <div className="ledger-sunken p-3">
              <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                BOT DEPLOYMENTS
              </span>
              <strong>{neonHealth.tables?.botDeployments ?? 0}</strong>
            </div>
          </div>
        </div>

        <div className="ledger-card p-5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4" style={{ color: "var(--data-telemetry)" }} />
            <h3 className="font-display text-base font-bold">Capacity &amp; Runtime Guard</h3>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs">
            <div className="ledger-sunken p-3">
              <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                VERCEL CPU
              </span>
              <strong style={{ color: "var(--data-cleared)" }}>0.000s (Static)</strong>
            </div>
            <div className="ledger-sunken p-3">
              <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                CF WORKER BUDGET
              </span>
              <strong style={{ color: "var(--data-cleared)" }}>&lt;= 5% (1 Worker)</strong>
            </div>
            <div className="ledger-sunken p-3">
              <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                CF CALLS / TICK
              </span>
              <strong>0 (Direct CORS)</strong>
            </div>
            <div className="ledger-sunken p-3">
              <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                KV WRITES / TICK
              </span>
              <strong>0 Writes</strong>
            </div>
          </div>
        </div>
      </div>

      {/* Security Vault & Preferences */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="ledger-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" style={{ color: "var(--action-primary)" }} />
            <h3 className="font-display text-base font-bold">Security Vault Specification</h3>
          </div>
          <ul className="space-y-2 text-xs" style={{ color: "var(--ink-secondary)" }}>
            <li className="flex items-center gap-2">
              <Lock className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--data-cleared)" }} />
              <span>Passwords hashed with PBKDF2-HMAC-SHA256 (100,000 iterations, random salt).</span>
            </li>
            <li className="flex items-center gap-2">
              <KeyRound className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--data-telemetry)" }} />
              <span>Exchange API keys &amp; secrets encrypted with AES-256-GCM before Neon storage.</span>
            </li>
            <li className="flex items-center gap-2">
              <Terminal className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--action-primary)" }} />
              <span>Mnemonic seed phrases and raw private keys are rejected automatically.</span>
            </li>
          </ul>
          <div className="pt-2">
            {onJumpToExchanges ? (
              <button
                type="button"
                onClick={onJumpToExchanges}
                className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Manage 26 Exchange APIs</span>
              </button>
            ) : (
              <Link
                href="/exchanges"
                className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Manage 26 Exchange APIs</span>
              </Link>
            )}
          </div>
        </div>

        <div className="ledger-card p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4" style={{ color: "var(--data-telemetry)" }} />
            <h3 className="font-display text-base font-bold">Display Preferences</h3>
          </div>

          <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
            <div>
              <p className="text-xs font-semibold">Appearance Theme</p>
              <p className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                Obsidian Dark (ApolloBot default) or Crisp Light
              </p>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
            >
              {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{theme === "dark" ? "Light Mode" : "Dark Mode"}</span>
            </button>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold">Interface Language</p>
              <p className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                EN / ID / JA
              </p>
            </div>
            <div className="inline-flex items-center gap-1">
              {(["en", "id", "ja"] as LanguageCode[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className="rounded px-2.5 py-1 font-mono text-xs uppercase"
                  style={{
                    backgroundColor: lang === code ? "var(--action-primary)" : "var(--bg-sunken)",
                    color: lang === code ? "var(--on-action-primary)" : "var(--ink-secondary)",
                    fontWeight: lang === code ? 700 : 500,
                  }}
                >
                  {code}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
