"use client";

import React from "react";
import Link from "next/link";
import { Database, Globe, LogIn, LogOut, Moon, Sun } from "lucide-react";
import { useAppContext } from "./AppContext";
import { BrandMark } from "./BrandMark";
import { LanguageCode } from "@/lib/i18n";

export function TopNav() {
  const {
    lang,
    setLang,
    theme,
    toggleTheme,
    user,
    neonHealth,
    logout,
    openLoginModal,
  } = useAppContext();

  return (
    <header
      className="sticky top-0 z-30 border-b backdrop-blur-md"
      style={{
        borderColor: "var(--border-hairline)",
        backgroundColor: "color-mix(in srgb, var(--bg-canvas) 92%, transparent)",
      }}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <BrandMark size={30} />
          <div className="leading-tight">
            <span className="block font-display text-sm font-bold tracking-tight sm:text-base">
              VetoDesk
            </span>
            <span
              className="hidden font-mono text-[10px] uppercase tracking-wider sm:block"
              style={{ color: "var(--ink-muted)" }}
            >
              7x24 CLOUD TRADING
            </span>
          </div>
        </Link>

        {!user && (
          <nav aria-label="Public navigation" className="hidden items-center gap-1 md:flex">
            {[
              { href: "/", label: "Overview" },
              { href: "/screener", label: "Screener" },
              { href: "/exchanges", label: "Exchanges" },
              { href: "/strategies", label: "Strategies" },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded px-2.5 py-1.5 font-mono text-xs font-medium transition-colors hover:bg-[var(--bg-sunken)]"
                style={{ color: "var(--ink-secondary)" }}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        )}

        <div className="flex items-center gap-1.5 sm:gap-2">
          <span
            className="hidden items-center gap-1 rounded border px-2 py-1 font-mono text-[10px] font-semibold sm:inline-flex"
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

          {user ? (
            <div
              className="inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[10px] sm:text-[11px]"
              style={{
                borderColor: "var(--border-hairline)",
                backgroundColor: "var(--bg-surface)",
                color: "var(--ink-primary)",
              }}
            >
              <span className="max-w-[92px] truncate font-semibold sm:max-w-none">
                {user.username}
              </span>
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
          ) : (
            <button
              type="button"
              onClick={openLoginModal}
              className="btn-primary inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-1.5 font-mono text-[11px] font-bold sm:px-3 sm:text-xs"
            >
              <LogIn className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Sign In</span>
            </button>
          )}

          <div
            className="inline-flex items-center rounded border px-1 py-0.5 sm:px-1.5 sm:py-1"
            style={{
              borderColor: "var(--border-hairline)",
              backgroundColor: "var(--bg-surface)",
            }}
          >
            <Globe className="mr-1 hidden h-3.5 w-3.5 sm:block" style={{ color: "var(--ink-muted)" }} />
            {(["en", "id", "ja"] as LanguageCode[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                aria-label={`Switch language to ${code.toUpperCase()}`}
                className="rounded px-1.5 py-0.5 font-mono text-[10px] uppercase transition-colors sm:text-[11px]"
                style={{
                  backgroundColor: lang === code ? "var(--action-primary)" : "transparent",
                  color: lang === code ? "var(--on-action-primary)" : "var(--ink-muted)",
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
            className="btn-secondary inline-flex h-7 w-7 items-center justify-center sm:h-8 sm:w-8"
          >
            {theme === "light" ? (
              <Moon className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            ) : (
              <Sun className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
