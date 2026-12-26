import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runLoggerAgent } from "@/lib/desk/agents/logger";
import { runLiveDeskScan } from "@/lib/desk/orchestrator";
import { loadOperatorPolicy } from "@/lib/desk/storage";
import { runStrategyOptimization } from "@/lib/strategy/engine";
import { fetchHourlyOhlcv } from "@/lib/strategy/ohlcv";

export const dynamic = "force-dynamic";

const DispatchSchema = z.object({
  asset: z.enum(["SOL-USD", "BTC-USD", "ETH-USD"]).default("SOL-USD"),
  capitalSol: z.number().min(10).max(1_000_000).default(1000),
});

export async function POST(req: NextRequest) {
  try {
    const text = await req.text();
    const raw = text.trim().length > 0 ? JSON.parse(text) : {};
    const parsed = DispatchSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid dispatch payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { asset, capitalSol } = parsed.data;
    const dataset = await fetchHourlyOhlcv(asset, false);
    const report = runStrategyOptimization(dataset, capitalSol);
    const policy = loadOperatorPolicy();

    // Feed strategy output through VetoDesk's strict 6-agent clearinghouse (never bypassing SKEPTIC/RISK/Operator)
    const scanResult = await runLiveDeskScan(asset);

    const strategyAudit = runLoggerAgent({
      asset,
      eventType: "CANDIDATE_SURFACED",
      originalSignal: `1000-SOL Strategy Winner ${report.winner.id} (${report.winner.family}): ${report.winner.netReturnPct}% return, Sharpe ${report.winner.sharpeRatio}, MaxDD ${report.winner.maxDrawdownPct}%, signal=${report.winner.liveSignal}`,
      evidenceUsed: [
        `Evaluated ${report.totalStrategiesEvaluated} strategies on ${report.candleCount} 1h candles (${report.dataSource})`,
        `Benchmark SHA-256: ${report.benchmarkHash}`,
      ],
      agentDecisions: {
        scout: `Strategy sweep nominated ${report.winner.id} (${report.winner.liveSignal})`,
        operator: "SENT_TO_6_AGENT_CLEARINGHOUSE",
      },
      policy,
      remainingDailyRiskUsd: scanResult.dashboard.summary.remainingRiskUsd,
      approvalStatus: "REQUIRES_FULL_6_AGENT_CLEARANCE",
      executionResult: scanResult.traces[0]?.finalStageOutcome ?? "NO_TRADE",
      finalOutcome: scanResult.traces[0]?.finalStageOutcome ?? "DISPATCHED_TO_DESK",
      failedAssumptions: report.winner.vetoDeskRiskCompliant
        ? []
        : [`Max drawdown ${report.winner.maxDrawdownPct}% exceeded 12% desk threshold.`],
      whatShouldBlockNextTime:
        "Strategy optimizer never executes directly; every signal must survive ANALYST, SKEPTIC, RISK, and Operator sign-off.",
    });

    return NextResponse.json({
      winner: report.winner,
      benchmarkHash: report.benchmarkHash,
      strategyAudit,
      deskOutcome: scanResult.traces[0]?.finalStageOutcome ?? "NO_TRACE",
      dashboard: scanResult.dashboard,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Strategy dispatch failed." },
      { status: 500 }
    );
  }
}
