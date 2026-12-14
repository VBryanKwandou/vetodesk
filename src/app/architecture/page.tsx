"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Lock, ShieldAlert, ShieldCheck } from "lucide-react";
import { useAppContext } from "@/components/AppContext";

const PIPELINE_STAGES = [
  {
    stage: "1. SCOUT",
    input: "Approved live market universe (6 spot pairs)",
    output: "GROK_TRADING_DESK/INBOX/*.json",
    gateRule: "Surfaces signals only. Zero authority to analyze, size, approve, or execute.",
  },
  {
    stage: "2. ANALYST",
    input: "CandidateSetup from INBOX/",
    output: "GROK_TRADING_DESK/RESEARCH/*.json",
    gateRule:
      "Must report both supporting and conflicting evidence plus exact invalidation. Rejects immediately if < 2 live venues respond.",
  },
  {
    stage: "3. SKEPTIC",
    input: "ResearchMemo from ANALYST",
    output: "CHALLENGED | REJECTED | CLEARED",
    gateRule:
      "Audits 9 adversarial failure modes (staleness, liquidity, spread, slippage, venue share, wash risk, echo feeds, contradictions, priced-in move).",
  },
  {
    stage: "4. RISK",
    input: "CLEARED review + live position state",
    output: "GROK_TRADING_DESK/TICKETS/*.json",
    gateRule:
      "Enforces 0.50% risk/trade, 15% max exposure, 1x spot only, and auto-locks entire desk at $1,500 daily drawdown.",
  },
  {
    stage: "5. OPERATOR + EXECUTOR",
    input: "Complete TradeTicket + Operator Confirmation",
    output: "GROK_TRADING_DESK/POSITIONS/*.json",
    gateRule:
      "Verifies all 8 mandatory fields, 4-stage pipeline trace, TTL, and SHA-256 integrity hash. Returns compromised tickets to RISK.",
  },
  {
    stage: "6. LOGGER",
    input: "Every candidate, veto, approval, fill & close",
    output: "GROK_TRADING_DESK/AUDIT_LOG/*.json",
    gateRule:
      "Append-only 10-field history + DAILY_REPORTS/. Losing trades cannot be deleted or rewritten; hashes anchorable on Solana Devnet.",
  },
];

export default function ArchitecturePage() {
  const { t } = useAppContext();

  return (
    <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6">
      <div className="border-b pb-6" style={{ borderColor: "var(--border-hairline)" }}>
        <p className="font-mono text-[11px] font-semibold uppercase tracking-widest" style={{ color: "var(--action-primary)" }}>
          SYSTEM SPECIFICATION &amp; GOVERNANCE DOSSIER
        </p>
        <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{t.archTitle}</h1>
        <p className="mt-1 max-w-2xl text-sm" style={{ color: "var(--ink-secondary)" }}>
          {t.archSubtitle}
        </p>
      </div>

      {/* Exact 6-Stage Pipeline */}
      <section className="mt-8">
        <h2 className="text-lg font-bold">Non-Bypassable Sequential State Machine</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {PIPELINE_STAGES.map((item) => (
            <div key={item.stage} className="ledger-card flex flex-col justify-between p-4">
              <div>
                <p className="font-mono text-xs font-bold" style={{ color: "var(--action-primary)" }}>
                  {item.stage}
                </p>
                <p className="mt-2 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
                  {item.gateRule}
                </p>
              </div>
              <div className="ledger-sunken mt-4 p-2.5 font-mono text-[10px]">
                <div>IN: {item.input}</div>
                <div className="mt-1 font-bold">OUT: {item.output}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Security & Hard Invariants */}
      <section className="mt-10 grid gap-6 lg:grid-cols-2">
        <div className="ledger-card p-6">
          <div className="flex items-center gap-2">
            <Lock className="h-5 w-5" style={{ color: "var(--data-cleared)" }} />
            <h2 className="text-lg font-bold">Enforced Security &amp; Safety Invariants</h2>
          </div>
          <ul className="mt-4 space-y-2.5 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
              <span>
                <strong>Capability Isolation:</strong> `assertAgentCapability()` and `assertPipelineTransition()` reject any cross-role call or skipped stage with `PolicyViolationError`.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
              <span>
                <strong>Tamper-Evident Tickets:</strong> RISK seals every ticket with a canonical SHA-256 `integrityHash`; EXECUTOR halts and returns the ticket to RISK if any field changes.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
              <span>
                <strong>Secret-Guard Storage:</strong> `assertNoSecretsInPayload()` blocks writes containing API keys, private keys, mnemonics, or OTP tokens before any file touches `GROK_TRADING_DESK`.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--data-cleared)" }} />
              <span>
                <strong>Take Over Boundary:</strong> Credentials, 2FA, withdrawals, and live exchange execution remain gated behind the human Take Over boundary.
              </span>
            </li>
          </ul>
        </div>

        <div className="ledger-card p-6">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5" style={{ color: "var(--action-primary)" }} />
            <h2 className="text-lg font-bold">Startup Positioning &amp; Adversarial SWOT</h2>
          </div>
          <div className="mt-4 space-y-3 text-xs leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
            <p>
              <strong>Why VetoDesk Exists:</strong> Autonomous single-prompt trading agents fail in production because the same model that finds a signal rationalizes sizing and execution. VetoDesk institutionalizes adversarial governance in software.
            </p>
            <p>
              <strong>Competitive Moat:</strong> Five independent rejection layers (ANALYST, SKEPTIC 9-point microstructure check, RISK exposure/drawdown lock, Operator explicit confirmation, and EXECUTOR hash/drift check) paired with verifiable Solana Devnet audit anchoring.
            </p>
            <p>
              <strong>Honest Risk Boundary:</strong> Default execution is strictly `PAPER_DRY_RUN` over multi-venue spot feeds. Real capital deployment requires regulated custody, hardware signing, and human Take Over sign-off.
            </p>
          </div>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/desk" className="btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Open Command Desk</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <Link href="/ledger" className="btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs">
              <span>Inspect Audit &amp; Solana Devnet</span>
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

