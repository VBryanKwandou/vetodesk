"use client";

import React from "react";
import {
  ChevronRight,
  Database,
  Fuel,
  Globe,
  KeyRound,
  LogOut,
  Moon,
  RefreshCw,
  Sun,
  TrendingUp,
  Trophy,
  User,
} from "lucide-react";
import { useAppContext } from "./AppContext";
import type { LanguageCode } from "@/lib/i18n";
import type { HomeShortcutTarget } from "@/components/ApolloHomeOverview";

export function OperatorAccountPanel({
  onJumpToExchanges,
  onOpenShortcut,
}: {
  onJumpToExchanges?: () => void;
  onOpenShortcut?: (target: HomeShortcutTarget) => void;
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
    openLoginModal,
  } = useAppContext();

  const go = (target: HomeShortcutTarget) => {
    if (onOpenShortcut) onOpenShortcut(target);
    else if (target === "API" || target === "EXCHANGES") onJumpToExchanges?.();
  };

  return (
    <div className="space-y-4">
      {/* ApolloBot Mine Profile Header */}
      <div className="ledger-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-3.5">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-full border"
            style={{
              backgroundColor: "var(--bg-sunken)",
              borderColor: "var(--action-primary)",
              color: "var(--action-primary)",
            }}
          >
            <User className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-bold">{user?.username ?? "Guest Preview"}</h2>
              <span
                className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase"
                style={{
                  backgroundColor: user ? "var(--data-cleared-bg)" : "var(--data-challenged-bg)",
                  color: user ? "var(--data-cleared)" : "var(--data-challenged)",
                }}
              >
                {user ? "CLOUD VIP" : "READ-ONLY DEMO"}
              </span>
            </div>
            <p className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
              Neon DB: {neonHealth.neonConnected ? `LIVE (${neonHealth.latencyMs ?? "-"} ms)` : "SYNC"} · ID: {user?.id?.slice(0, 12) ?? "-"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={refreshNeonHealth}
          className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Sync</span>
        </button>
      </div>

      {/* Gas Fee & Cloud Quota Card */}
      <div className="ledger-card grid grid-cols-2 gap-3 p-4 font-mono sm:grid-cols-4">
        <div className="ledger-sunken p-3">
          <span className="block text-[9px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Gas Fee Balance
          </span>
          <strong className="mt-1 block text-base" style={{ color: "var(--data-cleared)" }}>
            $0.00
          </strong>
          <span className="text-[9px]" style={{ color: "var(--ink-muted)" }}>
            Waived for Cloud Bots
          </span>
        </div>
        <div className="ledger-sunken p-3">
          <span className="block text-[9px] uppercase" style={{ color: "var(--ink-muted)" }}>
            7x24 Cloud Cron
          </span>
          <strong className="mt-1 block text-base">*/2m</strong>
          <span className="text-[9px]" style={{ color: "var(--data-cleared)" }}>
            &lt;= 1.00% CF Quota
          </span>
        </div>
        <div className="ledger-sunken p-3">
          <span className="block text-[9px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Bound Exchanges
          </span>
          <strong className="mt-1 block text-base" style={{ color: "var(--data-telemetry)" }}>
            {neonHealth.tables?.exchangeBindings ?? 0} / 26
          </strong>
          <span className="text-[9px]" style={{ color: "var(--ink-muted)" }}>
            AES-256 Encrypted
          </span>
        </div>
        <div className="ledger-sunken p-3">
          <span className="block text-[9px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Active Cloud Bots
          </span>
          <strong className="mt-1 block text-base" style={{ color: "var(--action-primary)" }}>
            {neonHealth.tables?.botDeployments ?? 0}
          </strong>
          <span className="text-[9px]" style={{ color: "var(--ink-muted)" }}>
            Vercel CPU: 0.000s
          </span>
        </div>
      </div>

      {/* ApolloBot Clean Menu List */}
      <div className="ledger-card divide-y overflow-hidden" style={{ borderColor: "var(--border-hairline)" }}>
        {[
          {
            label: "API Management (26 Exchanges)",
            sub: "Bind International CEX, Indonesia CEX & Solana DEX keys (Withdraw OFF)",
            icon: KeyRound,
            onClick: () => go("API"),
          },
          {
            label: "Gas & Cloud Server Center",
            sub: "7x24 cloud cron quota, live demo ticks, and zero gas fee waiver",
            icon: Fuel,
            onClick: () => go("GAS"),
          },
          {
            label: "Profit & 10Y Stress Analytics",
            sub: "10-year return, underwater drawdown, 9.3Y 6-TF & 19/19 stress tests",
            icon: TrendingUp,
            onClick: () => go("PROFIT"),
          },
          {
            label: "Strategy Ranking (525 Models)",
            sub: "Browse top Spot Grid, Futures Grid, DCA, DLMM LP & Arbitrage bots",
            icon: Trophy,
            onClick: () => go("RANKING"),
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--bg-sunken)]"
              style={{ borderColor: "var(--border-hairline)" }}
            >
              <div className="flex items-center gap-3">
                <Icon className="h-4 w-4 shrink-0" style={{ color: "var(--action-primary)" }} />
                <div>
                  <span className="block text-sm font-semibold">{item.label}</span>
                  <span className="block text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    {item.sub}
                  </span>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0" style={{ color: "var(--ink-muted)" }} />
            </button>
          );
        })}

        {/* Language Row */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="flex items-center gap-3">
            <Globe className="h-4 w-4 shrink-0" style={{ color: "var(--data-telemetry)" }} />
            <div>
              <span className="block text-sm font-semibold">Language</span>
              <span className="block text-[11px]" style={{ color: "var(--ink-muted)" }}>
                English / Bahasa Indonesia / Japanese
              </span>
            </div>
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

        {/* Appearance Row */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="flex items-center gap-3">
            {theme === "dark" ? (
              <Moon className="h-4 w-4 shrink-0" style={{ color: "var(--action-primary)" }} />
            ) : (
              <Sun className="h-4 w-4 shrink-0" style={{ color: "var(--action-primary)" }} />
            )}
            <div>
              <span className="block text-sm font-semibold">Appearance</span>
              <span className="block text-[11px]" style={{ color: "var(--ink-muted)" }}>
                Obsidian Dark or Light theme
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            className="btn-secondary px-3 py-1.5 font-mono text-xs"
          >
            {theme === "dark" ? "Light Mode" : "Dark Mode"}
          </button>
        </div>

        {/* Neon Security Summary */}
        <div
          className="flex items-center gap-3 px-4 py-3 font-mono text-[11px]"
          style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}
        >
          <Database className="h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
          <span>PBKDF2-HMAC-SHA256 (100k) · AES-256-GCM API Vault · SHA-256 Sessions</span>
        </div>

        {/* Sign Out / Sign In */}
        {user ? (
          <button
            type="button"
            onClick={logout}
            className="flex w-full items-center justify-center gap-2 px-4 py-3.5 font-mono text-xs font-bold transition-colors hover:opacity-85"
            style={{
              backgroundColor: "var(--data-rejected-bg)",
              color: "var(--data-rejected)",
            }}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        ) : (
          <div className="p-4">
            <button
              type="button"
              onClick={openLoginModal}
              className="btn-primary flex w-full items-center justify-center gap-2 px-4 py-3 font-mono text-xs font-bold"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>Sign In to Operator Account</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
