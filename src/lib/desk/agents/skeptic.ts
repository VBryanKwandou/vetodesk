import crypto from "node:crypto";
import { assertAgentCapability, assertPipelineTransition } from "../guards";
import { writeTimestampedJson } from "../storage";
import {
  MarketSnapshot,
  OperatorPolicy,
  ResearchMemo,
  SkepticReview,
  SkepticVerdict,
} from "../types";

export function runSkepticAgent(
  memo: ResearchMemo,
  snapshot: MarketSnapshot,
  policy: OperatorPolicy
): SkepticReview {
  assertAgentCapability("SKEPTIC", "CHALLENGE_OR_CLEAR");
  assertPipelineTransition(memo.stage, "SKEPTIC");

  const now = new Date();
  const id = `skp_${memo.asset.replace("-", "").toLowerCase()}_${crypto.randomBytes(3).toString("hex")}`;
  const isMajor = memo.asset === "BTC-USD" || memo.asset === "ETH-USD";
  const maxSpread = isMajor
    ? policy.immediateStopConditions.maxSpreadBpsMajor
    : policy.immediateStopConditions.maxSpreadBpsAlt;

  // 1. Stale data
  const isExpired = new Date(memo.validUntil).getTime() <= now.getTime();
  const stalePassed =
    !isExpired &&
    snapshot.quoteAgeSeconds <= policy.immediateStopConditions.maxQuoteAgeSeconds &&
    snapshot.liveVenueCount >= policy.immediateStopConditions.minLiveVenuesRequired;

  // 2. Thin liquidity
  const thinLiquidityPassed =
    snapshot.aggregateVolume24hUsd >= policy.immediateStopConditions.min24hVolumeUsd;

  // 3. Abnormal spreads
  const spreadPassed = snapshot.compositeSpreadBps <= maxSpread;

  // 4. Excessive slippage (modeled from composite spread + cross-venue basis impact for max $5k slice)
  const estimatedSlippageBps = Number(
    (snapshot.compositeSpreadBps * 1.35 + snapshot.crossVenueBasisBps * 0.25).toFixed(2)
  );
  const slippagePassed =
    estimatedSlippageBps <= policy.immediateStopConditions.maxEstimatedSlippageBps;

  // 5. Connected wallets / venue concentration
  const exchangeVenues = snapshot.venues.filter((v) => v.venue !== "coingecko");
  const totalExchVol = exchangeVenues.reduce((sum, v) => sum + v.volume24hUsd, 0);
  const maxVenueShare =
    totalExchVol > 0
      ? Math.max(...exchangeVenues.map((v) => v.volume24hUsd / totalExchVol))
      : 1;
  const connectedWalletsPassed = exchangeVenues.length >= 2 && maxVenueShare <= 0.92;

  // 6. Manipulation risk
  const manipulationPassed = snapshot.crossVenueBasisBps <= 55;

  // 7. Circular evidence
  const distinctSources = new Set(snapshot.venues.map((v) => v.venue));
  const circularPassed = distinctSources.size >= 2;

  // 8. Contradictions
  const hasSevereContradiction =
    memo.conflictingEvidence.some((c) => /below|invalidated|lag|low directional impulse/i.test(c)) &&
    memo.supportingEvidence.length <= memo.conflictingEvidence.length;
  const contradictionsPassed = !hasSevereContradiction;

  // 9. Catalysts already priced in
  const absMove = Math.abs(snapshot.change24hPct);
  const pricedInPassed = absMove <= 8.5;

  const checks: SkepticReview["checks"] = {
    staleData: {
      passed: stalePassed,
      detail: stalePassed
        ? `${snapshot.liveVenueCount} live venues within ${snapshot.quoteAgeSeconds}s age limit.`
        : `Quote age ${snapshot.quoteAgeSeconds}s, expired=${isExpired}, venues=${snapshot.liveVenueCount}.`,
      metricValue: `${snapshot.quoteAgeSeconds}s / ${snapshot.liveVenueCount}v`,
    },
    thinLiquidity: {
      passed: thinLiquidityPassed,
      detail: thinLiquidityPassed
        ? `24h volume $${(snapshot.aggregateVolume24hUsd / 1e6).toFixed(1)}M meets $${(policy.immediateStopConditions.min24hVolumeUsd / 1e6).toFixed(0)}M floor.`
        : `24h volume $${(snapshot.aggregateVolume24hUsd / 1e6).toFixed(1)}M is below $${(policy.immediateStopConditions.min24hVolumeUsd / 1e6).toFixed(0)}M floor.`,
      metricValue: `$${(snapshot.aggregateVolume24hUsd / 1e6).toFixed(1)}M`,
    },
    abnormalSpreads: {
      passed: spreadPassed,
      detail: spreadPassed
        ? `Composite spread ${snapshot.compositeSpreadBps.toFixed(2)} bps <= ${maxSpread} bps ceiling.`
        : `Composite spread ${snapshot.compositeSpreadBps.toFixed(2)} bps breaches ${maxSpread} bps ceiling.`,
      metricValue: `${snapshot.compositeSpreadBps.toFixed(2)} bps`,
    },
    excessiveSlippage: {
      passed: slippagePassed,
      detail: slippagePassed
        ? `Estimated slippage ${estimatedSlippageBps.toFixed(2)} bps <= ${policy.immediateStopConditions.maxEstimatedSlippageBps} bps max.`
        : `Estimated slippage ${estimatedSlippageBps.toFixed(2)} bps exceeds ${policy.immediateStopConditions.maxEstimatedSlippageBps} bps max.`,
      metricValue: `${estimatedSlippageBps.toFixed(2)} bps`,
    },
    connectedWallets: {
      passed: connectedWalletsPassed,
      detail: connectedWalletsPassed
        ? `Orderflow distributed across ${exchangeVenues.length} exchanges (max share ${(maxVenueShare * 100).toFixed(1)}%).`
        : `Single-venue concentration ${(maxVenueShare * 100).toFixed(1)}% or insufficient independent books.`,
      metricValue: `${(maxVenueShare * 100).toFixed(1)}% max share`,
    },
    manipulationRisk: {
      passed: manipulationPassed,
      detail: manipulationPassed
        ? `Cross-venue basis ${snapshot.crossVenueBasisBps.toFixed(2)} bps within normal arbitrage band.`
        : `Extreme cross-venue dislocation (${snapshot.crossVenueBasisBps.toFixed(2)} bps) flags wash/spoof risk.`,
      metricValue: `${snapshot.crossVenueBasisBps.toFixed(2)} bps basis`,
    },
    circularEvidence: {
      passed: circularPassed,
      detail: circularPassed
        ? `Verified across ${distinctSources.size} independent feeds (${Array.from(distinctSources).join(", ")}).`
        : `Only ${distinctSources.size} distinct feed(s); circular echo risk.`,
      metricValue: `${distinctSources.size} feeds`,
    },
    contradictions: {
      passed: contradictionsPassed,
      detail: contradictionsPassed
        ? "Supporting cross-venue metrics outweigh counter-arguments."
        : "Conflicting evidence undermines conviction; requires additional proof.",
      metricValue: `${memo.supportingEvidence.length} pro / ${memo.conflictingEvidence.length} con`,
    },
    catalystsPricedIn: {
      passed: pricedInPassed,
      detail: pricedInPassed
        ? `24h move (${snapshot.change24hPct >= 0 ? "+" : ""}${snapshot.change24hPct.toFixed(2)}%) not yet exhausted.`
        : `24h move (${snapshot.change24hPct.toFixed(2)}%) likely priced in; late chase rejected.`,
      metricValue: `${snapshot.change24hPct.toFixed(2)}% 24h`,
    },
  };

  // Hard failures -> REJECTED; Soft ambiguity -> CHALLENGED; All 9 pass -> CLEARED
  const hardFailure =
    !stalePassed ||
    !thinLiquidityPassed ||
    !spreadPassed ||
    !slippagePassed ||
    !manipulationPassed ||
    !circularPassed ||
    !pricedInPassed;

  const softChallenge = !connectedWalletsPassed || !contradictionsPassed;

  let verdict: SkepticVerdict = "CLEARED";
  let summary = "All 9 adversarial checks passed; cleared to enter RISK sizing gate.";

  if (hardFailure) {
    verdict = "REJECTED";
    const failedNames = Object.entries(checks)
      .filter(([, item]) => !item.passed)
      .map(([name]) => name);
    summary = `REJECTED: failed adversarial check(s): ${failedNames.join(", ")}.`;
  } else if (softChallenge) {
    verdict = "CHALLENGED";
    const challengedNames = Object.entries(checks)
      .filter(([, item]) => !item.passed)
      .map(([name]) => name);
    summary = `CHALLENGED: more evidence required on ${challengedNames.join(", ")}.`;
  }

  const review: SkepticReview = {
    id,
    candidateId: memo.candidateId,
    researchId: memo.id,
    asset: memo.asset,
    timestamp: now.toISOString(),
    verdict,
    summary,
    checks,
    estimatedSlippageBps,
    stage: "SKEPTIC",
  };

  writeTimestampedJson("RESEARCH", review.id, review);
  return review;
}
