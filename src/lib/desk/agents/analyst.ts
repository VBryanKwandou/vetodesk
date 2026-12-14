import crypto from "node:crypto";
import { assertAgentCapability, assertPipelineTransition } from "../guards";
import { writeTimestampedJson } from "../storage";
import { CandidateSetup, MarketSnapshot, OperatorPolicy, ResearchMemo } from "../types";

export function runAnalystAgent(
  candidate: CandidateSetup,
  snapshot: MarketSnapshot,
  policy: OperatorPolicy
): ResearchMemo {
  assertAgentCapability("ANALYST", "ANALYZE_CANDIDATE");
  assertPipelineTransition(candidate.stage, "ANALYST");

  const now = new Date();
  const id = `res_${candidate.asset.replace("-", "").toLowerCase()}_${crypto.randomBytes(3).toString("hex")}`;
  const isExpired = new Date(candidate.signalValidUntil).getTime() <= now.getTime();
  const minVenues = policy.immediateStopConditions.minLiveVenuesRequired;

  const sourcesUsed = snapshot.venues.map(
    (v) => `${v.venue}: last=$${v.last}, bid=$${v.bid}, ask=$${v.ask}, vol24h=$${v.volume24hUsd.toLocaleString("en-US")}`
  );

  // Never invent missing data: reject immediately if sources are missing or expired
  if (isExpired || snapshot.liveVenueCount < minVenues || snapshot.medianPrice <= 0) {
    const memo: ResearchMemo = {
      id,
      candidateId: candidate.id,
      asset: candidate.asset,
      timestamp: now.toISOString(),
      status: "REJECTED",
      direction: candidate.suggestedDirection,
      thesis: `Insufficient live multi-venue evidence for ${candidate.asset}; candidate cannot be supported without fabricated data.`,
      supportingEvidence: [
        `SCOUT surfaced signal: ${candidate.observedSignal}`,
      ],
      conflictingEvidence: [
        isExpired
          ? `Signal expired at ${candidate.signalValidUntil}.`
          : `Only ${snapshot.liveVenueCount} live approved venue(s) responded; policy requires >= ${minVenues}.`,
      ],
      currentMarketConditions: `Feed status=${snapshot.feedStatus}, liveVenues=${snapshot.liveVenueCount}, quoteAge=${snapshot.quoteAgeSeconds}s.`,
      invalidationCondition: "Missing live cross-venue confirmation invalidates setup immediately.",
      validUntil: candidate.signalValidUntil,
      sourcesUsed: sourcesUsed.length > 0 ? sourcesUsed : ["NONE_RESPONDED"],
      referenceEntryPrice: snapshot.medianPrice > 0 ? snapshot.medianPrice : candidate.metrics.medianPrice,
      stage: "ANALYST",
    };
    const fileName = writeTimestampedJson("RESEARCH", memo.id, memo);
    return { ...memo, fileName };
  }

  const supportingEvidence: string[] = [];
  const conflictingEvidence: string[] = [];

  const price = snapshot.medianPrice;
  const volMillions = snapshot.aggregateVolume24hUsd / 1_000_000;
  const minVolMillions = policy.immediateStopConditions.min24hVolumeUsd / 1_000_000;

  supportingEvidence.push(
    `${snapshot.liveVenueCount} independent approved venues agree within ${snapshot.crossVenueBasisBps.toFixed(2)} bps around $${price.toLocaleString("en-US", { maximumFractionDigits: 4 })}.`
  );
  if (snapshot.aggregateVolume24hUsd >= policy.immediateStopConditions.min24hVolumeUsd) {
    supportingEvidence.push(
      `24h spot liquidity of $${volMillions.toFixed(1)}M clears the $${minVolMillions.toFixed(0)}M minimum floor.`
    );
  } else {
    conflictingEvidence.push(
      `24h spot volume of $${volMillions.toFixed(1)}M sits below the $${minVolMillions.toFixed(0)}M institutional liquidity floor.`
    );
  }

  const absMove = Math.abs(snapshot.change24hPct);
  if (absMove >= 1.5 && absMove <= 7.0) {
    supportingEvidence.push(
      `24h spot change (${snapshot.change24hPct >= 0 ? "+" : ""}${snapshot.change24hPct.toFixed(2)}%) shows active trend participation without extreme blow-off extension.`
    );
  } else if (absMove > 7.0) {
    conflictingEvidence.push(
      `24h move of ${snapshot.change24hPct >= 0 ? "+" : ""}${snapshot.change24hPct.toFixed(2)}% indicates short-term overextension and mean-reversion risk.`
    );
  } else {
    conflictingEvidence.push(
      `24h change of ${snapshot.change24hPct >= 0 ? "+" : ""}${snapshot.change24hPct.toFixed(2)}% reflects low directional impulse; breakout may stall in range.`
    );
  }

  if (snapshot.crossVenueBasisBps > 35) {
    conflictingEvidence.push(
      `Cross-venue divergence (${snapshot.crossVenueBasisBps.toFixed(2)} bps) suggests fragmented orderbook depth or localized feed lag.`
    );
  } else {
    conflictingEvidence.push(
      `Tight cross-venue parity (${snapshot.crossVenueBasisBps.toFixed(2)} bps) leaves minimal arbitrage cushion after taker fees and slippage.`
    );
  }

  const hasFatalVolumeGap = snapshot.aggregateVolume24hUsd < policy.immediateStopConditions.min24hVolumeUsd * 0.5;
  const weakImpulse = absMove < 0.75 && snapshot.crossVenueBasisBps < 6;
  const status: "SUPPORTED" | "REJECTED" =
    hasFatalVolumeGap || weakImpulse ? "REJECTED" : "SUPPORTED";

  const direction = candidate.suggestedDirection;
  const invalidationPct = direction === "LONG" ? -1.4 : 1.4;
  const invalidationPrice = price * (1 + invalidationPct / 100);

  const thesis =
    status === "SUPPORTED"
      ? `${direction} ${candidate.asset} spot continuation anchored at $${price.toLocaleString("en-US", { maximumFractionDigits: 4 })} backed by ${snapshot.liveVenueCount}-venue price consensus and $${volMillions.toFixed(1)}M 24h turnover.`
      : `${candidate.asset} setup rejected at ANALYST stage: insufficient directional edge (${absMove.toFixed(2)}% 24h move, ${snapshot.crossVenueBasisBps.toFixed(2)} bps basis) or sub-threshold spot volume ($${volMillions.toFixed(1)}M).`;

  const memo: ResearchMemo = {
    id,
    candidateId: candidate.id,
    asset: candidate.asset,
    timestamp: now.toISOString(),
    status,
    direction,
    thesis,
    supportingEvidence,
    conflictingEvidence,
    currentMarketConditions: `${candidate.asset} spot median $${price.toLocaleString("en-US", { maximumFractionDigits: 4 })} (best bid $${snapshot.bestBid}, best ask $${snapshot.bestAsk}, spread ${snapshot.compositeSpreadBps.toFixed(2)} bps, 24h ${snapshot.change24hPct >= 0 ? "+" : ""}${snapshot.change24hPct.toFixed(2)}%, vol $${volMillions.toFixed(1)}M).`,
    invalidationCondition:
      direction === "LONG"
        ? `Thesis invalidated if ${candidate.asset} breaks below $${invalidationPrice.toLocaleString("en-US", { maximumFractionDigits: 4 })} (-1.40% from entry) or composite spread exceeds 25 bps.`
        : `Thesis invalidated if ${candidate.asset} reclaims above $${invalidationPrice.toLocaleString("en-US", { maximumFractionDigits: 4 })} (+1.40% from entry) or composite spread exceeds 25 bps.`,
    validUntil: candidate.signalValidUntil,
    sourcesUsed,
    referenceEntryPrice: price,
    stage: "ANALYST",
  };

  const fileName = writeTimestampedJson("RESEARCH", memo.id, memo);
  return { ...memo, fileName };
}
