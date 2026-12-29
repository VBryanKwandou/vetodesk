"use client";

import React from "react";
import { ShieldCheck } from "lucide-react";

export function Footer() {
  return (
    <footer
      className="mt-10 hidden border-t py-4 md:block"
      style={{
        borderColor: "var(--border-hairline)",
        backgroundColor: "var(--bg-sunken)",
      }}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
        <span>VetoDesk · 7x24 Cloud Trading · 26 Exchanges · Neon Live · 0.000s Vercel</span>
        <span className="inline-flex items-center gap-1" style={{ color: "var(--data-cleared)" }}>
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Cloud Demo Ready · Withdraw OFF</span>
        </span>
      </div>
    </footer>
  );
}
