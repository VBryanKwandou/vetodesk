"use client";

import React from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { useAppContext } from "./AppContext";
import { BrandMark } from "./BrandMark";

export function Footer() {
  const { t } = useAppContext();

  return (
    <footer
      className="mt-16 border-t py-8"
      style={{
        borderColor: "var(--border-hairline)",
        backgroundColor: "var(--bg-sunken)",
      }}
    >
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-start gap-3">
          <BrandMark size={28} />
          <div>
            <p className="font-display text-sm font-bold">VetoDesk · GROK_TRADING_DESK</p>
            <p className="mt-0.5 max-w-xl text-xs" style={{ color: "var(--ink-secondary)" }}>
              {t.footerNote}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs" style={{ color: "var(--ink-secondary)" }}>
          <Link href="/" className="hover:underline">
            {t.navOverview}
          </Link>
          <Link href="/desk" className="hover:underline">
            {t.navDesk}
          </Link>
          <Link href="/strategies" className="hover:underline">
            {t.navStrategies}
          </Link>
          <Link href="/ledger" className="hover:underline">
            {t.navLedger}
          </Link>
          <Link href="/architecture" className="hover:underline">
            {t.navArchitecture}
          </Link>
          <span className="inline-flex items-center gap-1 font-mono text-[11px]" style={{ color: "var(--data-cleared)" }}>
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>PAPER_DRY_RUN · 1X SPOT</span>
          </span>
        </div>
      </div>
    </footer>
  );
}

