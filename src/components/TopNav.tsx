"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Database, Globe, LogOut, Moon, Play, ShieldAlert, Sun } from "lucide-react";
import { useAppContext } from "./AppContext";
import { BrandMark } from "./BrandMark";
import { LanguageCode } from "@/lib/i18n";

export function TopNav() {
  const pathname = usePathname();
  const {
    lang,
    setLang,
    theme,
    toggleTheme,
    t,
    openTakeOver,
    openWalkthrough,
    user,
    neonHealth,
    logout,
  } = useAppContext();

  const navItems = [
    { href: "/", label: t.navOverview },
    { href: "/screener", label: t.navScreener },
    { href: "/exchanges", label: t.navExchanges },
    { href: "/desk", label: t.navDesk },
    { href: "/strategies", label: t.navStrategies },
    { href: "/ledger", label: t.navLedger },
    { href: "/architecture", label: t.navArchitecture },
  ];

  return (
    <header
      className="sticky top-0 z-30 border-b backdrop-blur-md"
      style={{
        borderColor: "var(--border-hairline)",
        backgroundColor: "color-mix(in srgb, var(--bg-canvas) 88%, transparent)",
      }}
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-3 group">
            <BrandMark size={34} />
            <div className="leading-tight">
              <span className="block font-display text-base font-bold tracking-tight">
                VetoDesk
              </span>
              <span
                className="block font-mono text-[10px] uppercase tracking-wider"
                style={{ color: "var(--ink-muted)" }}
              >
                {t.brandTagline}
              </span>
            </div>
          </Link>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1">
            {navItems.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded px-3 py-1.5 text-sm font-medium transition-colors"
                  style={{
                    backgroundColor: active ? "var(--bg-sunken)" : "transparent",
                    color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                    border: active
                      ? "1px solid var(--border-hairline)"
                      : "1px solid transparent",
                  }}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[10px] font-semibold"
            style={{
              borderColor: "var(--border-hairline)",
              backgroundColor: neonHealth.neonConnected
                ? "var(--data-cleared-bg)"
                : "var(--data-challenged-bg)",
              color: neonHealth.neonConnected
                ? "var(--data-cleared)"
                : "var(--data-challenged)",
            }}
            title={
              neonHealth.neonConnected
                ? `Neon Postgres ${neonHealth.dbName} (${neonHealth.latencyMs ?? "-"} ms)`
                : "Neon database connecting"
            }
          >
            <Database className="h-3 w-3" aria-hidden="true" />
            <span>{neonHealth.neonConnected ? "NEON LIVE" : "NEON"}</span>
          </span>

          {user && (
            <div
              className="inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px]"
              style={{
                borderColor: "var(--border-hairline)",
                backgroundColor: "var(--bg-surface)",
                color: "var(--ink-primary)",
              }}
            >
              <span className="font-semibold">{user.username}</span>
              <button
                type="button"
                onClick={logout}
                aria-label="Sign out"
                title="Sign out"
                className="rounded p-0.5 hover:opacity-75"
                style={{ color: "var(--data-rejected)" }}
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={openWalkthrough}
            className="btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.guidedTour}</span>
          </button>

          <button
            type="button"
            onClick={() => openTakeOver("Operator Permission & Live Exchange Gate")}
            className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 font-mono text-xs font-medium"
            style={{
              backgroundColor: "var(--data-challenged-bg)",
              color: "var(--data-challenged)",
              border: "1px solid var(--border-hairline)",
            }}
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.takeOverLabel}</span>
          </button>

          <div
            className="inline-flex items-center rounded border px-1.5 py-1"
            style={{
              borderColor: "var(--border-hairline)",
              backgroundColor: "var(--bg-surface)",
            }}
          >
            <Globe className="mr-1 h-3.5 w-3.5" style={{ color: "var(--ink-muted)" }} />
            {(["en", "id", "ja"] as LanguageCode[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                aria-label={`Switch language to ${code.toUpperCase()}`}
                className="rounded px-1.5 py-0.5 font-mono text-[11px] uppercase transition-colors"
                style={{
                  backgroundColor: lang === code ? "var(--ink-primary)" : "transparent",
                  color: lang === code ? "var(--bg-canvas)" : "var(--ink-muted)",
                  fontWeight: lang === code ? 700 : 500,
                }}
              >
                {code}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle light or dark theme"
            className="btn-secondary inline-flex h-8 w-8 items-center justify-center"
          >
            {theme === "light" ? (
              <Moon className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Sun className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile Nav Strip */}
      <div
        className="flex md:hidden items-center gap-1 overflow-x-auto whitespace-nowrap border-t px-2 py-1.5 text-xs"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        {navItems.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex shrink-0 items-center gap-1 rounded px-2.5 py-1 font-medium"
              style={{
                color: active ? "var(--action-primary)" : "var(--ink-secondary)",
                fontWeight: active ? 700 : 500,
              }}
            >
              {item.href === "/architecture" && <BookOpen className="h-3 w-3" />}
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>
    </header>
  );
}

