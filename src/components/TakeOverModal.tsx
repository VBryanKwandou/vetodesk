"use client";

import React from "react";
import { KeyRound, Lock, ShieldAlert, X } from "lucide-react";
import { useAppContext } from "./AppContext";

export function TakeOverModal() {
  const { takeOverContext, closeTakeOver } = useAppContext();

  if (!takeOverContext) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(14, 16, 19, 0.72)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="takeover-title"
    >
      <div className="ledger-card w-full max-w-lg overflow-hidden">
        <div className="ledger-rule-triad" />
        <div className="p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <span
                className="inline-flex h-10 w-10 items-center justify-center rounded"
                style={{
                  backgroundColor: "var(--data-challenged-bg)",
                  color: "var(--data-challenged)",
                }}
              >
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <p
                  className="font-mono text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--data-challenged)" }}
                >
                  MANDATORY SECURITY BOUNDARY // TAKE OVER
                </p>
                <h2 id="takeover-title" className="text-lg font-bold">
                  Human Take Over Required
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={closeTakeOver}
              aria-label="Close Take Over modal"
              className="btn-secondary p-1.5"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div
            className="ledger-sunken mt-4 p-4 text-sm leading-relaxed"
            style={{ color: "var(--ink-secondary)" }}
          >
            <p className="font-semibold" style={{ color: "var(--ink-primary)" }}>
              Requested Operation: {takeOverContext}
            </p>
            <p className="mt-2">
              Per VetoDesk governance invariants, AI agents are strictly forbidden from
              accessing exchange credentials, API secrets, wallet seed phrases, 2FA
              challenges, withdrawals, or live order signing permissions.
            </p>
          </div>

          <ul className="mt-4 space-y-2 text-xs" style={{ color: "var(--ink-secondary)" }}>
            <li className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
              <span>
                GROK_TRADING_DESK enforces secret-guard rejection — zero credentials can be
                written to disk.
              </span>
            </li>
            <li className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 shrink-0" style={{ color: "var(--data-telemetry)" }} />
              <span>
                Live execution remains locked in PAPER_DRY_RUN mode. Only the human operator may
                connect external accounts or sign transactions directly in a browser wallet.
              </span>
            </li>
          </ul>

          <div className="mt-6 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={closeTakeOver}
              className="btn-primary px-4 py-2 text-sm"
            >
              Acknowledge & Return to Paper Desk
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

