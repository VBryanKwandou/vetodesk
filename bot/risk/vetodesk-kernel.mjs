// Embedded VetoDesk 6-Agent Separation-of-Powers Kernel (0% Vercel Compute)
// Runs locally inside the standalone bot: SCOUT -> ANALYST -> SKEPTIC -> RISK -> EXECUTOR -> LOGGER

import crypto from "node:crypto";

export const VETODESK_POLICY = Object.freeze({
  maxRiskPerTradePct: 0.5,
  dailyLossLockPct: 1.5,
  maxTotalExposurePct: 15.0,
  leverageForbiddenByDefault: true,
  maxSpreadBpsMajor: 18,
  maxSpreadBpsMicin: 65,
  executionMode: "PAPER_DRY_RUN",
});

export function evaluateSixGateKernel({
  symbol,
  assetClass,
  priceUsd,
  spreadBps,
  signal,
  equityUsd = 100_000,
  dailyPnlPct = 0,
  openExposurePct = 0,
  allowFuturesUnlock = false,
}) {
  const ts = new Date().toISOString();
  const trace = {};

  // Gate 1: SCOUT
  if (!Number.isFinite(priceUsd) || priceUsd <= 0 || Math.abs(signal.targetAlloc) < 0.05) {
    trace.scout = "NO_ACTIONABLE_SIGNAL";
    return finalizeKernel(symbol, assetClass, priceUsd, signal, "NO_TRADE", trace, ts);
  }
  trace.scout = `SURFACED(${symbol}@${priceUsd})`;

  // Gate 2: ANALYST
  const hasEdge =
    signal.reason !== "HOLD_FLAT" &&
    signal.reason !== "STABLE_CARRY_HOLD" &&
    signal.reason !== "HMM_STRESS_DEFENSE";
  if (!hasEdge) {
    trace.analyst = "REJECTED_NO_EDGE";
    return finalizeKernel(symbol, assetClass, priceUsd, signal, "REJECTED_AT_ANALYST", trace, ts);
  }
  trace.analyst = `SUPPORTED(${signal.reason}|regime=${signal.regime})`;

  // Gate 3: SKEPTIC
  const maxSpread =
    assetClass === "MEMECOIN_MICIN"
      ? VETODESK_POLICY.maxSpreadBpsMicin
      : VETODESK_POLICY.maxSpreadBpsMajor;
  if (spreadBps !== null && spreadBps > maxSpread) {
    trace.skeptic = `REJECTED_SPREAD(${spreadBps}>${maxSpread}bps)`;
    return finalizeKernel(symbol, assetClass, priceUsd, signal, "REJECTED_AT_SKEPTIC", trace, ts);
  }
  if (signal.regime === "STRESS_CRASH_VOL" && signal.targetAlloc > 0 && assetClass === "MEMECOIN_MICIN") {
    trace.skeptic = "CHALLENGED_MICIN_STRESS_REGIME";
    return finalizeKernel(symbol, assetClass, priceUsd, signal, "CHALLENGED_AT_SKEPTIC", trace, ts);
  }
  trace.skeptic = "CLEARED";

  // Gate 4: RISK
  if (dailyPnlPct <= -VETODESK_POLICY.dailyLossLockPct) {
    trace.risk = "DESK_LOCKED_DAILY_LOSS_LIMIT";
    return finalizeKernel(symbol, assetClass, priceUsd, signal, "LOCKED_AT_RISK", trace, ts);
  }
  const requiresUnlock = signal.targetAlloc < 0 || Math.abs(signal.targetAlloc) > 1.0;
  if (requiresUnlock && !allowFuturesUnlock) {
    trace.risk = "BLOCKED_REQUIRES_FUTURES_UNLOCK";
    return finalizeKernel(symbol, assetClass, priceUsd, signal, "REQUIRES_OPERATOR_UNLOCK", trace, ts);
  }
  const remExposure = Math.max(0, VETODESK_POLICY.maxTotalExposurePct - openExposurePct);
  if (remExposure < 0.5) {
    trace.risk = "REJECTED_EXPOSURE_CAP";
    return finalizeKernel(symbol, assetClass, priceUsd, signal, "REJECTED_AT_RISK", trace, ts);
  }
  const sizedPct = Math.min(remExposure, Math.abs(signal.targetAlloc) * 5.0); // conservative <=5% per position
  const sizeUsd = Math.round((equityUsd * (sizedPct / 100)) * 100) / 100;
  const maxRiskUsd = Math.round(equityUsd * (VETODESK_POLICY.maxRiskPerTradePct / 100) * 100) / 100;
  trace.risk = `APPROVED_SIZE($${sizeUsd}|${sizedPct.toFixed(2)}%|maxLoss=$${maxRiskUsd})`;

  // Gate 5: EXECUTOR (paper dry-run only; never auto-sends live orders)
  trace.executor = `PAPER_TICKET_READY(${signal.targetAlloc >= 0 ? "LONG" : "SHORT"} ${symbol})`;

  return finalizeKernel(symbol, assetClass, priceUsd, signal, "PAPER_DRY_RUN_APPROVED", trace, ts, {
    sizeUsd,
    sizedPct: Number(sizedPct.toFixed(2)),
    maxRiskUsd,
  });
}

function finalizeKernel(symbol, assetClass, priceUsd, signal, outcome, trace, timestamp, sizing = null) {
  // Gate 6: LOGGER (append-only SHA-256 hash)
  const payload = { timestamp, symbol, assetClass, priceUsd, signal, outcome, trace, sizing };
  const auditHash = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return { ...payload, auditHash };
}
