"use client";

import React, { useState } from "react";
import {
  Activity,
  ArrowLeftRight,
  CheckCircle2,
  ExternalLink,
  Layers,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { apiUrl } from "@/lib/api-client";
import { METHOD_LABELS, type VenueTrialReport } from "@/lib/strategy/types";

function fmtUsd(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return "-";
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${val.toFixed(2)}`;
}

export function VenueTrialSection({
  initialReport,
  loading,
}: {
  initialReport: VenueTrialReport | null;
  loading: boolean;
}) {
  const [report, setReport] = useState<VenueTrialReport | null>(initialReport);
  const [refreshing, setRefreshing] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const active = report ?? initialReport;

  const handleRefreshLive = async () => {
    setRefreshing(true);
    setErrMsg(null);
    try {
      const res = await fetch(apiUrl("/api/strategy/venue-trial?live=1"), { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setReport(json as VenueTrialReport);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed to refresh live venues.");
    } finally {
      setRefreshing(false);
    }
  };

  if (loading && !active) {
    return (
      <section className="mt-10 border-t pt-8" style={{ borderColor: "var(--border-hairline)" }}>
        <div
          className="ledger-card h-56 animate-pulse p-6"
          style={{ backgroundColor: "var(--bg-sunken)" }}
        />
      </section>
    );
  }

  if (!active) return null;

  const { jupiterQuotes, dexPools, cexPerpVenues, arbitrageSnapshot, methodTickets, devnetTrial } =
    active;
  const primarySwap = jupiterQuotes.find((q) => q.swapInstructionsOk) ?? null;

  return (
    <section
      id="venue-trial"
      className="mt-12 border-t pt-8"
      style={{ borderColor: "var(--border-hairline)" }}
    >
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p
            className="font-mono text-[11px] font-semibold uppercase tracking-widest"
            style={{ color: "var(--action-primary)" }}
          >
            LIVE MULTI-VENUE TRIAL · JUPITER V6 · METEORA · RAYDIUM · ORCA · OKX · HYPERLIQUID
          </p>
          <h2 className="mt-1 text-xl font-bold sm:text-2xl">
            Solana Devnet Trial &amp; Live CEX/DEX Execution Check
          </h2>
          <p className="mt-1 max-w-3xl text-sm" style={{ color: "var(--ink-secondary)" }}>
            Real live quotes from Jupiter Trading API v1 (including v6 `swap-instructions`),
            Meteora DLMM &amp; DAMM v2, Raydium, Orca Whirlpool, OKX Perp, Hyperliquid Perp,
            Kraken, and Coinbase bound to all 15 winning strategies from the 500-strategy Aperture
            registry.
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={handleRefreshLive}
          className="btn-secondary inline-flex items-center gap-2 px-4 py-2 font-mono text-xs disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          <span>{refreshing ? "Refreshing Venues..." : "Refresh Live Venues"}</span>
        </button>
      </div>

      {errMsg && (
        <div className="ledger-card mt-4 p-3 text-xs" style={{ color: "var(--data-rejected)" }}>
          {errMsg}
        </div>
      )}

      {/* Devnet Proof + Live Arb Strip */}
      <div className="mt-5 grid gap-4 lg:grid-cols-12">
        <div className="ledger-card p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
              <h3 className="text-sm font-bold">Solana Devnet Trial &amp; Jupiter v6 Proof</h3>
            </div>
            <span
              className="rounded px-2 py-0.5 font-mono text-[10px] font-bold"
              style={{
                backgroundColor:
                  devnetTrial.proofStatus === "CONFIRMED_ON_CHAIN"
                    ? "var(--data-cleared-bg)"
                    : "var(--data-challenged-bg)",
                color:
                  devnetTrial.proofStatus === "CONFIRMED_ON_CHAIN"
                    ? "var(--data-cleared)"
                    : "var(--data-challenged)",
              }}
            >
              {devnetTrial.proofStatus}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums sm:grid-cols-4">
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                DEVNET SLOT / EPOCH
              </span>
              <strong>
                {devnetTrial.slot.toLocaleString("en-US")} / {devnetTrial.epoch}
              </strong>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                FEE / BALANCE
              </span>
              <strong>
                {devnetTrial.feeLamports} lam / {devnetTrial.balanceSol} SOL
              </strong>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                JUPITER V6 IX
              </span>
              <strong>
                {primarySwap?.swapInstructionsOk
                  ? `${primarySwap.swapProgramId?.slice(0, 8)}...`
                  : "PENDING"}
              </strong>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                SETUP IX / ALTS
              </span>
              <strong>
                {primarySwap?.setupInstructionsCount ?? 0} /{" "}
                {primarySwap?.addressLookupTablesCount ?? 0}
              </strong>
            </div>
          </div>

          <p className="mt-3 font-mono text-[10px]" style={{ color: "var(--ink-secondary)" }}>
            Memo: {devnetTrial.memoText}
          </p>
          <p className="mt-1 text-[11px]" style={{ color: "var(--ink-muted)" }}>
            Signer: {devnetTrial.signerPubkey} · {devnetTrial.note}
          </p>
          {devnetTrial.explorerUrl && (
            <a
              href={devnetTrial.explorerUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-secondary mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
            >
              <span>View Devnet Transaction</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>

        <div className="ledger-card p-5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4" style={{ color: "var(--data-telemetry)" }} />
              <h3 className="text-sm font-bold">Live CEX-vs-DEX Arb Snapshot</h3>
            </div>
            <span
              className="rounded px-2 py-0.5 font-mono text-[10px] font-bold"
              style={{
                backgroundColor: arbitrageSnapshot.actionable
                  ? "var(--data-cleared-bg)"
                  : "var(--bg-sunken)",
                color: arbitrageSnapshot.actionable ? "var(--data-cleared)" : "var(--ink-muted)",
              }}
            >
              {arbitrageSnapshot.actionable ? "ACTIONABLE" : "TIGHT"}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2.5 font-mono text-[11px] tabular-nums">
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                BEST BUY VENUE
              </span>
              <strong className="block truncate">{arbitrageSnapshot.bestBuyVenue ?? "-"}</strong>
              <span>${arbitrageSnapshot.bestBuyPrice.toFixed(4)}</span>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                BEST SELL VENUE
              </span>
              <strong className="block truncate">{arbitrageSnapshot.bestSellVenue ?? "-"}</strong>
              <span>${arbitrageSnapshot.bestSellPrice.toFixed(4)}</span>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                RAW SPREAD ({arbitrageSnapshot.venuesCompared}v)
              </span>
              <strong>{arbitrageSnapshot.rawSpreadBps.toFixed(2)} bps</strong>
            </div>
            <div className="ledger-sunken p-2.5">
              <span className="block text-[9px]" style={{ color: "var(--ink-muted)" }}>
                NET AFTER FEES+1MS
              </span>
              <strong
                style={{
                  color:
                    arbitrageSnapshot.netArbBps > 0 ? "var(--data-cleared)" : "var(--ink-secondary)",
                }}
              >
                {arbitrageSnapshot.netArbBps >= 0 ? "+" : ""}
                {arbitrageSnapshot.netArbBps.toFixed(2)} bps
              </strong>
            </div>
          </div>
          <p className="mt-3 font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
            Only pools with &gt;= $100K TVL included. Est. cost:{" "}
            {arbitrageSnapshot.estimatedFeesAndSlipBps} bps (fees + {active.slippage1msBps} bps 1ms
            slippage/leg). Trial Hash: {active.trialHash.slice(0, 16)}...
          </p>
        </div>
      </div>

      {/* Jupiter Trading API Quotes */}
      <div className="mt-6">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4" style={{ color: "var(--action-primary)" }} />
          <h3 className="text-base font-bold">Jupiter Trading API v1 Live Swap Quotes</h3>
        </div>
        <div className="ledger-card mt-2.5 overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr
                className="border-b font-mono text-[10px] uppercase tracking-wider"
                style={{
                  borderColor: "var(--border-hairline)",
                  color: "var(--ink-muted)",
                  backgroundColor: "var(--bg-sunken)",
                }}
              >
                <th className="px-3 py-2">Route</th>
                <th className="px-3 py-2 text-right">Input</th>
                <th className="px-3 py-2 text-right">Output</th>
                <th className="px-3 py-2 text-right">Eff. Price</th>
                <th className="px-3 py-2 text-right">Impact %</th>
                <th className="px-3 py-2">AMM Route</th>
                <th className="px-3 py-2">Swap Ix</th>
                <th className="px-3 py-2 text-right">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y font-mono tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
              {jupiterQuotes.map((q) => (
                <tr key={q.label} className="hover:bg-[var(--bg-sunken)]">
                  <td className="px-3 py-2 font-bold">{q.label}</td>
                  <td className="px-3 py-2 text-right">{q.inAmountUi}</td>
                  <td className="px-3 py-2 text-right font-semibold">{q.outAmountUi}</td>
                  <td className="px-3 py-2 text-right">{q.effectivePrice}</td>
                  <td className="px-3 py-2 text-right">{q.priceImpactPct}%</td>
                  <td className="px-3 py-2 text-[11px]">{q.routeLabels.join(" + ") || "-"}</td>
                  <td className="px-3 py-2">
                    {q.swapInstructionsOk ? (
                      <span
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor: "var(--data-cleared-bg)",
                          color: "var(--data-cleared)",
                        }}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        OK
                      </span>
                    ) : (
                      <span style={{ color: "var(--ink-muted)" }}>Quote</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">{q.latencyMs}ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* DEX Pools + CEX/Perp Side-by-Side */}
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <div>
          <h3 className="text-sm font-bold">DEX Liquidity Pools (Meteora / Raydium / Orca)</h3>
          <div className="mt-2.5 space-y-2">
            {dexPools.map((p) => (
              <div key={p.poolAddress} className="ledger-card flex items-center justify-between gap-3 p-3 font-mono text-[11px] tabular-nums">
                <div>
                  <div className="font-bold">
                    {p.venue} · {p.pair}
                  </div>
                  <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    TVL {fmtUsd(p.tvlUsd)} · 24h Vol {fmtUsd(p.volume24hUsd)} · Fee {p.feeBps} bps
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-bold">${p.currentPrice}</div>
                  <div className="text-[10px]" style={{ color: "var(--data-cleared)" }}>
                    APR {p.aprPct}%
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className="text-sm font-bold">CEX &amp; Perp Venues (OKX / Hyperliquid / Kraken / Coinbase)</h3>
          <div className="mt-2.5 space-y-2">
            {cexPerpVenues.map((c) => (
              <div key={c.venue} className="ledger-card flex items-center justify-between gap-3 p-3 font-mono text-[11px] tabular-nums">
                <div>
                  <div className="font-bold">
                    {c.venue} · {c.symbol}
                  </div>
                  <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    Bid ${c.bid} / Ask ${c.ask} · Spread {c.spreadBps} bps
                    {c.openInterestUsd ? ` · OI ${fmtUsd(c.openInterestUsd)}` : ""}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-bold">${c.mid}</div>
                  <div className="text-[10px]" style={{ color: "var(--ink-secondary)" }}>
                    {c.fundingRateBps8h !== null ? `Fund ${c.fundingRateBps8h}bp/8h` : c.kind}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 15-Method Live Execution Dry-Run Tickets */}
      <div className="mt-6">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
          <h3 className="text-base font-bold">15-Method Live Dry-Run Execution Tickets</h3>
        </div>
        <div className="ledger-card mt-2.5 overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead>
              <tr
                className="border-b font-mono text-[10px] uppercase tracking-wider"
                style={{
                  borderColor: "var(--border-hairline)",
                  color: "var(--ink-muted)",
                  backgroundColor: "var(--bg-sunken)",
                }}
              >
                <th className="px-3 py-2">Method / Winner</th>
                <th className="px-3 py-2">Live Venue</th>
                <th className="px-3 py-2">Mode</th>
                <th className="px-3 py-2 text-right">Entry</th>
                <th className="px-3 py-2 text-right">Stop / TP</th>
                <th className="px-3 py-2 text-right">Size</th>
                <th className="px-3 py-2 text-right">BT Net</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y font-mono tabular-nums" style={{ borderColor: "var(--border-hairline)" }}>
              {methodTickets.map((t) => (
                <tr key={t.method} className="hover:bg-[var(--bg-sunken)]">
                  <td className="px-3 py-2">
                    <div className="font-bold">{METHOD_LABELS[t.method] ?? t.method}</div>
                    <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                      {t.strategyId} · {t.asset} · {t.timeframe}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-[11px]">{t.venue}</td>
                  <td className="px-3 py-2 text-[10px]">
                    {t.directionMode} {t.leverage}x
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">{t.liveEntryPrice}</td>
                  <td className="px-3 py-2 text-right text-[10px]">
                    {t.stopPrice} / {t.takeProfitPrice}
                  </td>
                  <td className="px-3 py-2 text-right">{t.paperAllocSol} SOL</td>
                  <td
                    className="px-3 py-2 text-right font-bold"
                    style={{
                      color:
                        t.backtestNetReturnPct >= 0
                          ? "var(--data-cleared)"
                          : "var(--data-rejected)",
                    }}
                  >
                    {t.backtestNetReturnPct >= 0 ? "+" : ""}
                    {t.backtestNetReturnPct}%
                  </td>
                  <td className="px-3 py-2">
                    {t.trialStatus === "PAPER_DRY_RUN_VERIFIED" ? (
                      <span
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor: "var(--data-cleared-bg)",
                          color: "var(--data-cleared)",
                        }}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        DRY RUN
                      </span>
                    ) : (
                      <span
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor: "var(--data-challenged-bg)",
                          color: "var(--data-challenged)",
                        }}
                      >
                        <Lock className="h-3 w-3" />
                        UNLOCK
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
