"use client";

import React, { useState } from "react";
import {
  Activity,
  Database,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
  User,
} from "lucide-react";
import { useAppContext } from "./AppContext";
import { BrandMark } from "./BrandMark";
import type { LanguageCode } from "@/lib/i18n";

export function OperatorLoginGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, authLoading, neonHealth, login, theme, toggleTheme, lang, setLang } =
    useAppContext();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (authLoading) {
    return (
      <div className="mx-auto flex min-h-[75vh] max-w-md flex-col items-center justify-center px-4 text-center">
        <BrandMark size={48} />
        <p className="mt-4 font-mono text-xs uppercase tracking-wider" style={{ color: "var(--ink-muted)" }}>
          Verifying Neon PostgreSQL session...
        </p>
      </div>
    );
  }

  if (user) {
    return <>{children}</>;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!username.trim() || !password) {
      setErrorMsg("Enter both operator username and password.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await login(username.trim(), password);
      if (!res.ok) {
        setErrorMsg(res.error || "Invalid credentials.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[82vh] max-w-md flex-col justify-center px-4 py-8">
      {/* Top Utility Strip (mirrors ApolloBot login top-right Language + Appearance) */}
      <div className="mb-6 flex items-center justify-between">
        <span
          className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[10px] font-bold uppercase"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: neonHealth.neonConnected
              ? "var(--data-cleared-bg)"
              : "var(--data-challenged-bg)",
            color: neonHealth.neonConnected
              ? "var(--data-cleared)"
              : "var(--data-challenged)",
          }}
        >
          <Database className="h-3 w-3" aria-hidden="true" />
          <span>
            {neonHealth.neonConnected
              ? `NEON LIVE (${neonHealth.latencyMs ?? "-"} ms)`
              : "NEON SYNCING"}
          </span>
        </span>

        <div className="flex items-center gap-2">
          <div
            className="inline-flex items-center rounded border px-1.5 py-0.5"
            style={{
              borderColor: "var(--border-hairline)",
              backgroundColor: "var(--bg-surface)",
            }}
          >
            <Globe className="mr-1 h-3 w-3" style={{ color: "var(--ink-muted)" }} />
            {(["en", "id", "ja"] as LanguageCode[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                className="rounded px-1.5 py-0.5 font-mono text-[10px] uppercase"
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
            className="btn-secondary inline-flex h-7 w-7 items-center justify-center"
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Centered Emblem & Title */}
      <div className="mb-6 flex flex-col items-center text-center">
        <div
          className="flex h-16 w-16 items-center justify-center rounded-2xl border p-2"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-strong)",
            boxShadow: "var(--shadow-card)",
          }}
        >
          <BrandMark size={44} />
        </div>
        <h1 className="mt-4 font-display text-2xl font-bold tracking-tight">
          VetoDesk Quant Terminal
        </h1>
        <p className="mt-1 text-xs" style={{ color: "var(--ink-muted)" }}>
          ApolloBot-parity 26-exchange hub, 525-bot screener &amp; 6-agent desk
        </p>
      </div>

      {/* Login Card */}
      <div className="ledger-card overflow-hidden">
        <div className="ledger-rule-triad" />
        <form onSubmit={handleSubmit} className="space-y-4 p-6" noValidate>
          <div>
            <label
              htmlFor="operator-username"
              className="mb-1.5 block font-mono text-[10px] font-bold uppercase tracking-wider"
              style={{ color: "var(--ink-muted)" }}
            >
              Operator Username
            </label>
            <div className="relative">
              <User
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--ink-muted)" }}
                aria-hidden="true"
              />
              <input
                id="operator-username"
                name="username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter operator username"
                className="w-full rounded border py-2.5 pl-10 pr-3.5 text-sm outline-none transition-colors"
                style={{
                  backgroundColor: "var(--bg-sunken)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--ink-primary)",
                }}
                disabled={submitting}
                required
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="operator-password"
              className="mb-1.5 block font-mono text-[10px] font-bold uppercase tracking-wider"
              style={{ color: "var(--ink-muted)" }}
            >
              Operator Password
            </label>
            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--ink-muted)" }}
                aria-hidden="true"
              />
              <input
                id="operator-password"
                name="password"
                type={showPass ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter operator password"
                className="w-full rounded border py-2.5 pl-10 pr-11 text-sm outline-none transition-colors"
                style={{
                  backgroundColor: "var(--bg-sunken)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--ink-primary)",
                }}
                disabled={submitting}
                required
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? "Hide password" : "Show password"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1"
                style={{ color: "var(--ink-muted)" }}
              >
                {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded border px-3 py-2 font-mono text-xs"
              style={{
                backgroundColor: "var(--data-rejected-bg)",
                color: "var(--data-rejected)",
                borderColor: "var(--data-rejected)",
              }}
            >
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="btn-primary flex w-full items-center justify-center gap-2 px-4 py-3 text-sm font-bold disabled:opacity-60"
          >
            <Lock className="h-4 w-4" aria-hidden="true" />
            <span>{submitting ? "Authenticating..." : "Login to Dashboard"}</span>
          </button>

          <div
            className="grid grid-cols-2 gap-2 border-t pt-4 font-mono text-[10px]"
            style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}
          >
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--data-cleared)" }} />
              <span>PBKDF2 100k + AES-256</span>
            </div>
            <div className="flex items-center justify-end gap-1.5">
              <Activity className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--data-telemetry)" }} />
              <span>0.000s Vercel · CF &lt;= 5%</span>
            </div>
          </div>
        </form>
      </div>

      <p className="mt-4 text-center font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
        DB: {neonHealth.dbName ?? "neondb"} · 26 Exchanges Ready · Session Token SHA-256 Hashed
      </p>
    </div>
  );
}
