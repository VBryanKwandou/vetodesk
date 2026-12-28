"use client";

import React, { useState } from "react";
import {
  Activity,
  Database,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { useAppContext } from "./AppContext";
import { BrandMark } from "./BrandMark";

export function OperatorLoginGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, authLoading, neonHealth, login } = useAppContext();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (authLoading) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-4 text-center">
        <BrandMark size={42} />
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
    <div className="mx-auto flex min-h-[78vh] max-w-5xl items-center justify-center px-4 py-10 sm:px-6">
      <div className="grid w-full gap-6 lg:grid-cols-12">
        {/* Left: System Status & Telemetry Context */}
        <div className="flex flex-col justify-between lg:col-span-6">
          <div>
            <div className="flex items-center gap-3">
              <BrandMark size={40} />
              <div>
                <p
                  className="font-mono text-[10px] font-bold uppercase tracking-widest"
                  style={{ color: "var(--action-primary)" }}
                >
                  VETODESK // OPERATOR ACCESS
                </p>
                <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
                  Unified Trading & Exchange Terminal
                </h1>
              </div>
            </div>

            <p className="mt-4 text-sm leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              Sign in with your Neon PostgreSQL-backed operator credentials to unlock the
              real-time 525-bot screener (drawdown, portfolio growth, trade summary matrix),
              ApolloBot-grade 26-exchange API Hub (International CEX, Indonesian National CEX,
              and Solana DEX), and the 6-agent clearinghouse.
            </p>

            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <div className="ledger-card p-3.5">
                <div className="flex items-center gap-2 font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                  <Database className="h-3.5 w-3.5" style={{ color: neonHealth.neonConnected ? "var(--data-cleared)" : "var(--data-challenged)" }} />
                  <span>Neon PostgreSQL</span>
                </div>
                <p
                  className="mt-1.5 font-mono text-sm font-bold"
                  style={{ color: neonHealth.neonConnected ? "var(--data-cleared)" : "var(--data-challenged)" }}
                >
                  {neonHealth.neonConnected ? "CONNECTED" : "CHECKING..."}
                </p>
                <p className="mt-0.5 font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                  {neonHealth.neonConnected
                    ? `DB: ${neonHealth.dbName} (${neonHealth.latencyMs ?? "-"} ms)`
                    : "Awaiting edge health probe"}
                </p>
              </div>

              <div className="ledger-card p-3.5">
                <div className="flex items-center gap-2 font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                  <Activity className="h-3.5 w-3.5" style={{ color: "var(--data-telemetry)" }} />
                  <span>Compute Budget</span>
                </div>
                <p className="mt-1.5 font-mono text-sm font-bold" style={{ color: "var(--ink-primary)" }}>
                  0.000s Vercel CPU
                </p>
                <p className="mt-0.5 font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                  Cloudflare &lt;= 5% · 0 KV/tick
                </p>
              </div>
            </div>
          </div>

          <div
            className="ledger-sunken mt-6 flex flex-wrap items-center gap-4 px-4 py-3 font-mono text-[11px]"
            style={{ color: "var(--ink-secondary)" }}
          >
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" style={{ color: "var(--data-cleared)" }} />
              <span>PBKDF2-HMAC-SHA256 (100k)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5" style={{ color: "var(--data-telemetry)" }} />
              <span>AES-256-GCM API Vault</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="h-3.5 w-3.5" style={{ color: "var(--ink-muted)" }} />
              <span>26 Venues Ready</span>
            </span>
          </div>
        </div>

        {/* Right: Sign-In Card */}
        <div className="lg:col-span-6">
          <div className="ledger-card overflow-hidden">
            <div className="ledger-rule-triad" />
            <form onSubmit={handleSubmit} className="p-6 sm:p-8" noValidate>
              <div className="flex items-center justify-between border-b pb-4" style={{ borderColor: "var(--border-hairline)" }}>
                <div>
                  <h2 className="font-display text-lg font-bold">Operator Sign In</h2>
                  <p className="mt-0.5 text-xs" style={{ color: "var(--ink-muted)" }}>
                    Session persisted in Neon Postgres (`vetodesk_sessions`)
                  </p>
                </div>
                <span
                  className="inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] font-bold uppercase"
                  style={{
                    backgroundColor: neonHealth.neonConnected ? "var(--data-cleared-bg)" : "var(--data-challenged-bg)",
                    color: neonHealth.neonConnected ? "var(--data-cleared)" : "var(--data-challenged)",
                  }}
                >
                  {neonHealth.neonConnected ? "DB LIVE" : "PROBING"}
                </span>
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="operator-username"
                    className="mb-1.5 block font-mono text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    Operator Username
                  </label>
                  <input
                    id="operator-username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter operator username"
                    className="w-full rounded border px-3.5 py-2.5 text-sm outline-none transition-colors focus:ring-2"
                    style={{
                      backgroundColor: "var(--bg-sunken)",
                      borderColor: "var(--border-hairline)",
                      color: "var(--ink-primary)",
                    }}
                    disabled={submitting}
                    required
                  />
                </div>

                <div>
                  <label
                    htmlFor="operator-password"
                    className="mb-1.5 block font-mono text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    Operator Password
                  </label>
                  <div className="relative">
                    <input
                      id="operator-password"
                      name="password"
                      type={showPass ? "text" : "password"}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter operator password"
                      className="w-full rounded border px-3.5 py-2.5 pr-11 text-sm outline-none transition-colors focus:ring-2"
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
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="mt-4 rounded border px-3.5 py-2.5 font-mono text-xs"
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
                className="btn-primary mt-6 flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                <span>{submitting ? "Authenticating with Neon..." : "Sign In to Dashboard"}</span>
              </button>

              <p className="mt-4 text-center font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                Zero plaintext passwords stored. Tokens hashed via SHA-256 before persistence.
              </p>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
