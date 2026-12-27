// Standalone Autonomous Live Bot Runner (0% Vercel Compute)
// Performs ONLY lightweight HTTP price fetches; executes all Kalman/GARCH/OU/HMM/Ensemble algorithms
// and VetoDesk 6-gate compliance checks locally.
//
// Usage:
//   node bot/run-live-bot.mjs --once
//   node bot/run-live-bot.mjs --daemon --interval=60

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { UNIVERSE_10Y } from "./core/asset-profiles.mjs";
import { fetchLightweightQuotes } from "./execution/lightweight-feed.mjs";
import { evaluateSixGateKernel } from "./risk/vetodesk-kernel.mjs";
import { buildIndicatorBundle, evaluateBarSignal } from "./strategies/alpha-ensemble.mjs";

const ROOT = process.cwd();
const CACHE_DIR = path.join(ROOT, "bot", "data-cache");
const OUT_LOG = path.join(ROOT, "GROK_TRADING_DESK", "AUDIT_LOG", "bot-live-cycle.json");

function parseArgs(argv) {
  const once = argv.includes("--once") || !argv.includes("--daemon");
  const intArg = argv.find((a) => a.startsWith("--interval="));
  const intervalSec = intArg ? Math.max(15, Number(intArg.split("=")[1]) || 60) : 60;
  const allowFuturesUnlock = argv.includes("--unlock-futures");
  return { once, intervalSec, allowFuturesUnlock };
}

function loadCachedHistory(sym) {
  const fp = path.join(CACHE_DIR, `${sym.replace(/[^A-Za-z0-9_-]/g, "_")}_10y.json`);
  if (!fs.existsSync(fp)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(fp, "utf8"));
    return Array.isArray(j.bars) && j.bars.length >= 60 ? j.bars : null;
  } catch {
    return null;
  }
}

async function runSingleCycle(allowFuturesUnlock) {
  const t0 = Date.now();
  const { fetchedAt, quotes, sourceStatus } = await fetchLightweightQuotes();
  const todayStr = fetchedAt.slice(0, 10);

  const decisions = [];
  let openExposurePct = 0;

  for (const profile of UNIVERSE_10Y) {
    const q = quotes[profile.sym];
    const hist = loadCachedHistory(profile.sym);
    if (!q || !hist) continue;

    // Append latest lightweight live quote as the current evaluation bar (without mutating cache)
    const liveBars = hist.slice(-260).concat([
      {
        date: todayStr,
        o: q.priceUsd,
        h: q.priceUsd,
        l: q.priceUsd,
        c: q.priceUsd,
        v: 0,
      },
    ]);

    const ind = buildIndicatorBundle(liveBars, profile);
    const sig = evaluateBarSignal(
      ind,
      profile,
      ind.n - 1,
      allowFuturesUnlock ? "LONG_SHORT_PERP_FX" : "SPOT_1X_VETODESK",
      0,
      0
    );

    const kernelResult = evaluateSixGateKernel({
      symbol: profile.sym,
      assetClass: profile.assetClass,
      priceUsd: q.priceUsd,
      spreadBps: q.spreadBps ?? null,
      signal: sig,
      equityUsd: 100_000,
      dailyPnlPct: 0,
      openExposurePct,
      allowFuturesUnlock,
    });

    if (kernelResult.outcome === "PAPER_DRY_RUN_APPROVED" && kernelResult.sizing) {
      openExposurePct += kernelResult.sizing.sizedPct;
    }

    decisions.push({
      sym: profile.sym,
      assetClass: profile.assetClass,
      venue: q.venue,
      livePriceUsd: q.priceUsd,
      spreadBps: q.spreadBps,
      regime: sig.regime,
      targetAlloc: sig.targetAlloc,
      reason: sig.reason,
      kernelOutcome: kernelResult.outcome,
      sizing: kernelResult.sizing,
      auditHash: kernelResult.auditHash.slice(0, 16),
    });
  }

  const approved = decisions.filter((d) => d.kernelOutcome === "PAPER_DRY_RUN_APPROVED");
  const cycleHash = crypto
    .createHash("sha256")
    .update(JSON.stringify({ fetchedAt, count: decisions.length, approved: approved.map((a) => a.sym) }))
    .digest("hex");

  const receipt = {
    botName: "Apex-VetoDesk Autonomous Bot",
    vercelComputePct: 0,
    fetchedAt,
    elapsedMs: Date.now() - t0,
    sourceStatus,
    instrumentsEvaluated: decisions.length,
    approvedPaperTickets: approved.length,
    openExposurePct: Number(openExposurePct.toFixed(2)),
    cycleHash,
    decisions,
  };

  fs.mkdirSync(path.dirname(OUT_LOG), { recursive: true });
  fs.writeFileSync(OUT_LOG, JSON.stringify(receipt, null, 2));

  console.log(
    `[${fetchedAt}] Cycle complete in ${receipt.elapsedMs}ms | evaluated=${decisions.length} | approved=${approved.length} | exposure=${receipt.openExposurePct}% | hash=${cycleHash.slice(0, 12)}`
  );
  console.log("Sources:", sourceStatus);
  if (approved.length > 0) {
    console.log(
      "Approved paper tickets:",
      approved.map((a) => `${a.sym}@${a.livePriceUsd} (${a.reason}, $${a.sizing?.sizeUsd})`).join(" | ")
    );
  }
  return receipt;
}

async function main() {
  const { once, intervalSec, allowFuturesUnlock } = parseArgs(process.argv.slice(2));
  await runSingleCycle(allowFuturesUnlock);
  if (!once) {
    console.log(`Daemon mode active: lightweight poll every ${intervalSec}s (Ctrl+C to stop).`);
    setInterval(() => {
      runSingleCycle(allowFuturesUnlock).catch((err) => console.error("Cycle error:", err.message));
    }, intervalSec * 1000);
  }
}

main().catch((err) => {
  console.error("Bot startup failed:", err);
  process.exit(1);
});
