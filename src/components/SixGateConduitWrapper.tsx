"use client";

import dynamic from "next/dynamic";
import React from "react";
import { AgentRole } from "@/lib/desk/types";

const ThreeSixGateConduit = dynamic(() => import("./ThreeSixGateConduit"), {
  ssr: false,
  loading: () => (
    <div
      className="ledger-card flex h-[432px] flex-col justify-between p-5"
      aria-busy="true"
      aria-label="Loading 3D clearing conduit"
    >
      <div className="h-4 w-48 animate-pulse rounded" style={{ backgroundColor: "var(--bg-sunken)" }} />
      <div className="h-72 w-full animate-pulse rounded" style={{ backgroundColor: "var(--bg-sunken)" }} />
      <div className="h-6 w-full animate-pulse rounded" style={{ backgroundColor: "var(--bg-sunken)" }} />
    </div>
  ),
});

export function SixGateConduitWrapper(props: {
  activeGate?: AgentRole;
  onSelectGate?: (role: AgentRole) => void;
  summary?: {
    rejected: number;
    challenged: number;
    awaitingApproval: number;
    openPositions: number;
  };
}) {
  return <ThreeSixGateConduit {...props} />;
}

