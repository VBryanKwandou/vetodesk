import crypto from "node:crypto";
import { assertAgentCapability } from "../guards";
import { writeTimestampedJson } from "../storage";
import { CandidateSetup, MarketSnapshot, OperatorPolicy } from "../types";

export interface ScoutScanResult {
  candidates: CandidateSetup[];
  skippedAssets: Array<{ asset: string; reason: string }>;
}

export function runScoutAgent(
  snapshots: MarketSnapshot[],
  policy: OperatorPolicy,
  options?: { focusAsset?: string }
): ScoutScanResult {
  assertAgentCapability("SCOUT", "SURFACE_CANDIDATE");

  const candidates: CandidateSetup[] = [];
  const skippedAssets: Array<{ asset: string; reason: string }> = [];

  for (const snap of snapshots) {
    if (!policy.allowedMarketsAndAssets.includes(snap.asset)) {
      skippedAssets.push({ asset: snap.asset, reason: "Asset outside operator-approved universe." });
      continue;
    }
    if (options?.focusAsset && options.focusAsset !== "ALL" && snap.asset !== options.focusAsset) {
      continue;
    }
    if (snap.liveVenueCount === 0 || snap.medianPrice <= 0) {
      skippedAssets.push({ asset: snap.asset, reason: "No live quotes returned from approved sources." });
      continue;
    }

    const absMove = Math.abs(snap.change24hPct);
    const basis = snap.crossVenueBasisBps;
    const spread = snap.compositeSpreadBps;
    const isMajor = snap.asset === "BTC-USD" || snap.asset === "ETH-USD";
    const spreadCeiling = isMajor
      ? policy.immediateStopConditions.maxSpreadBpsMajor
      : policy.immediateStopConditions.maxSpreadBpsAlt;

    let observedSignal = "";
    let whySetupMatters = "";
    let suggestedDirection: "LONG" | "SHORT" = snap.change24hPct >= 0 ? "LONG" : "SHORT";

    if (basis >= 8) {
      observedSignal = `Cross-venue price dislocation of ${basis.toFixed(2)} bps across ${snap.liveVenueCount} approved venues ($${snap.medianPrice.toLocaleString("en-US", { maximumFractionDigits: 4 })} median)`;
      whySetupMatters =
        "Inter-exchange divergence above 8 bps indicates temporary orderflow imbalance that either converges or precedes directional continuation.";
    } else if (absMove >= 2.2) {
      observedSignal = `24h directional move of ${snap.change24hPct >= 0 ? "+" : ""}${snap.change24hPct.toFixed(2)}% on $${(snap.aggregateVolume24hUsd / 1e6).toFixed(1)}M verified 24h spot turnover`;
      whySetupMatters =
        "Sustained spot momentum expansion above 2.2% with deep multi-venue turnover warrants thesis investigation and liquidity verification.";
    } else if (spread > spreadCeiling * 0.7) {
      observedSignal = `Spread expansion to ${spread.toFixed(2)} bps approaching ceiling (${spreadCeiling} bps) on ${snap.asset}`;
      whySetupMatters =
        "Orderbook spread widening often precedes liquidity thinning or volatility expansion; requires immediate analyst and skeptic verification.";
    } else if (options?.focusAsset === snap.asset || candidates.length === 0) {
      // Surface the tightest high-liquidity spot baseline candidate when explicitly requested or when scanning full desk
      observedSignal = `Active spot regime check: ${snap.change24hPct >= 0 ? "+" : ""}${snap.change24hPct.toFixed(2)}% 24h, ${basis.toFixed(2)} bps cross-venue basis, ${spread.toFixed(2)} bps best spread`;
      whySetupMatters =
        "Surfaced for baseline multi-agent verification against operator liquidity, catalyst exhaustion, and risk-reward thresholds.";
      suggestedDirection = snap.change24hPct >= -0.5 ? "LONG" : "SHORT";
    } else {
      skippedAssets.push({
        asset: snap.asset,
        reason: `Quiet tape (${absMove.toFixed(2)}% 24h, ${basis.toFixed(2)} bps basis); no dislocation surfaced.`,
      });
      continue;
    }

    const ttlMinutes = policy.immediateStopConditions.ticketTtlMinutes;
    const now = new Date();
    const validUntil = new Date(now.getTime() + ttlMinutes * 60_000).toISOString();
    const id = `cand_${snap.asset.replace("-", "").toLowerCase()}_${crypto.randomBytes(3).toString("hex")}`;
    const originalSource = snap.venues
      .map((v) => `${v.venue.toUpperCase()} ($${v.last.toLocaleString("en-US", { maximumFractionDigits: 4 })})`)
      .join(" | ");

    const candidate: CandidateSetup = {
      id,
      asset: snap.asset,
      timestamp: now.toISOString(),
      observedSignal,
      originalSource,
      whySetupMatters,
      signalValidUntil: validUntil,
      signalTtlMinutes: ttlMinutes,
      suggestedDirection,
      metrics: {
        medianPrice: snap.medianPrice,
        crossVenueBasisBps: snap.crossVenueBasisBps,
        compositeSpreadBps: snap.compositeSpreadBps,
        aggregateVolume24hUsd: snap.aggregateVolume24hUsd,
        change24hPct: snap.change24hPct,
        liveVenueCount: snap.liveVenueCount,
      },
      stage: "SCOUT",
    };

    const fileName = writeTimestampedJson("INBOX", candidate.id, candidate);
    candidates.push({ ...candidate, fileName });
  }

  return { candidates, skippedAssets };
}
