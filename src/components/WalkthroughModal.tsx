"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CheckCircle2, ShieldCheck, X } from "lucide-react";
import { useAppContext } from "./AppContext";

const TOUR_STEPS = [
  {
    stage: "01 // SCOUT",
    title: "Surface Live Dislocations Without Bias",
    summary:
      "SCOUT monitors Coinbase, Kraken, and CoinGecko for cross-venue basis, 24h momentum shifts, and spread anomalies across 6 approved spot pairs. It writes timestamped JSON candidates to GROK_TRADING_DESK/INBOX and is blocked from analyzing, sizing, or executing.",
    folder: "GROK_TRADING_DESK/INBOX",
    rule: "Zero self-approval: SCOUT cannot advance its own signal.",
  },
  {
    stage: "02 // ANALYST",
    title: "Dual-Sided Thesis & Explicit Invalidation",
    summary:
      "ANALYST investigates every candidate using real cross-venue quotes. It records both supporting evidence and conflicting evidence (never hidden), defines the exact price/spread invalidation condition, and rejects weak or degraded feeds.",
    folder: "GROK_TRADING_DESK/RESEARCH",
    rule: "No fabricated data: < 2 live venues triggers immediate REJECTED.",
  },
  {
    stage: "03 // SKEPTIC",
    title: "Nine Adversarial Checks — Guilty Until Proven",
    summary:
      "SKEPTIC assumes every setup is wrong. It tests stale data, thin liquidity, abnormal spreads, slippage, venue concentration, manipulation basis, circular feeds, contradictions, and priced-in moves — emitting CHALLENGED, REJECTED, or CLEARED.",
    folder: "GROK_TRADING_DESK/REJECTED",
    rule: "SKEPTIC can challenge or veto, never approve or size.",
  },
  {
    stage: "04 // RISK",
    title: "Hard Limits, 1x Spot Cap & Auto Daily Lock",
    summary:
      "RISK evaluates only CLEARED setups. It caps max risk at $500 (0.50%), total exposure at $15,000, forbids leverage (1x spot), locks the entire desk if daily loss hits $1,500, and signs a SHA-256 TradeTicket awaiting operator confirmation.",
    folder: "GROK_TRADING_DESK/TICKETS",
    rule: "RISK may reduce or reject; never increases size beyond policy.",
  },
  {
    stage: "05 // OPERATOR + EXECUTOR",
    title: "Explicit Operator Sign-Off & Hash Verification",
    summary:
      "EXECUTOR refuses any ticket missing operator approval, any of the 8 required fields, valid TTL, or an intact SHA-256 hash. On any mismatch it returns the ticket to RISK instead of retrying blindly. Credentials/live orders always trigger Take Over.",
    folder: "GROK_TRADING_DESK/POSITIONS",
    rule: "EXECUTOR has zero authority to alter asset, size, stop, or exit.",
  },
  {
    stage: "06 // LOGGER + SOLANA DEVNET",
    title: "Append-Only Forensic Ledger & Devnet Memo Proof",
    summary:
      "LOGGER appends all 10 mandatory audit fields (including failed assumptions and next-time blockers) into AUDIT_LOG. Operators can anchor any audit entry's SHA-256 hash onto Solana Devnet via MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr.",
    folder: "GROK_TRADING_DESK/AUDIT_LOG",
    rule: "Append-only invariant: losing trades can never be deleted or edited.",
  },
];

export function WalkthroughModal() {
  const { walkthroughOpen, closeWalkthrough } = useAppContext();
  const [stepIdx, setStepIdx] = useState(0);

  if (!walkthroughOpen) return null;

  const current = TOUR_STEPS[stepIdx];
  const isLast = stepIdx === TOUR_STEPS.length - 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(14, 16, 19, 0.72)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="walkthrough-title"
    >
      <div className="ledger-card w-full max-w-2xl overflow-hidden">
        <div className="ledger-rule-triad" />
        <div className="p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <span
                className="font-mono text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--action-primary)" }}
              >
                {current.stage} ({stepIdx + 1} / {TOUR_STEPS.length})
              </span>
              <h2 id="walkthrough-title" className="mt-1 text-xl font-bold">
                {current.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={closeWalkthrough}
              aria-label="Close walkthrough"
              className="btn-secondary p-1.5"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Step progress strip */}
          <div className="mt-4 grid grid-cols-6 gap-1.5">
            {TOUR_STEPS.map((step, idx) => (
              <button
                key={step.stage}
                type="button"
                onClick={() => setStepIdx(idx)}
                className="h-1.5 rounded-sm transition-colors"
                aria-label={`Jump to step ${idx + 1}`}
                style={{
                  backgroundColor:
                    idx <= stepIdx ? "var(--action-primary)" : "var(--border-hairline)",
                }}
              />
            ))}
          </div>

          <p className="mt-5 text-sm leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
            {current.summary}
          </p>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="ledger-sunken p-3">
              <p
                className="font-mono text-[10px] uppercase tracking-wider"
                style={{ color: "var(--ink-muted)" }}
              >
                Workspace Artifact
              </p>
              <p className="mt-1 font-mono text-xs font-semibold">{current.folder}</p>
            </div>
            <div className="ledger-sunken p-3">
              <p
                className="font-mono text-[10px] uppercase tracking-wider"
                style={{ color: "var(--ink-muted)" }}
              >
                Enforced Invariant
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-xs font-medium">
                <ShieldCheck className="h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
                <span>{current.rule}</span>
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              disabled={stepIdx === 0}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs disabled:opacity-40"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Previous</span>
            </button>

            <div className="flex items-center gap-2">
              {isLast ? (
                <Link
                  href="/desk"
                  onClick={closeWalkthrough}
                  className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Launch Live Desk</span>
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => setStepIdx((i) => Math.min(TOUR_STEPS.length - 1, i + 1))}
                  className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
                >
                  <span>Next Stage</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

