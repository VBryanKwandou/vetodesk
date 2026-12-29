// Standalone Real-Time Forward-Test Demo Runner (0% Vercel Compute, $0 Real Money)
// Runs the 5 Tier-1 Passed candidates against live multi-venue market data,
// keeps the 3 Vetoed groups blocked ($0), and persists to Neon Postgres + local append-only logs.
//
// Usage:
//   npx tsx bot/forward-test-demo.ts --once
//   npx tsx bot/forward-test-demo.ts --cycles=3 --interval=10
//   npx tsx bot/forward-test-demo.ts --daemon --interval=60
//   npx tsx bot/forward-test-demo.ts --reset --once

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { neon } from "@neondatabase/serverless";
import {
  createInitialForwardSession,
  evaluateForwardTestTick,
  PROMOTED_TIER1_CANDIDATES,
} from "../src/lib/forward-test/engine";
import { fetchForwardMarketBundle } from "../src/lib/forward-test/market-fetcher";
import type { ForwardTestSessionState, ForwardTradeRecord } from "../src/lib/forward-test/types";

const ROOT = process.cwd();
const STATE_PATH = path.join(ROOT, "GROK_TRADING_DESK", "POSITIONS", "forward-test-demo-state.json");
const JSONL_LOG_PATH = path.join(ROOT, "GROK_TRADING_DESK", "AUDIT_LOG", "forward-test-demo-log.jsonl");
const CF_DATA_PATH = path.join(ROOT, "cloudflare-worker", "src", "forward-test-data.json");
const PUBLIC_DATA_PATH = path.join(ROOT, "public", "data", "forward-test-data.json");
const SESSION_ID = "demo-tier1-primary";

function parseEnvFile(filePath: string): Record<string, string> {
  const map: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return map;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.+)$/);
    if (m) map[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return map;
}

function parseCliArgs(argv: string[]) {
  const daemon = argv.includes("--daemon");
  const reset = argv.includes("--reset");
  const cyclesArg = argv.find((a) => a.startsWith("--cycles="));
  const intArg = argv.find((a) => a.startsWith("--interval="));
  const cycles = daemon ? Infinity : cyclesArg ? Math.max(1, Number(cyclesArg.split("=")[1]) || 1) : 1;
  const intervalSec = intArg ? Math.max(3, Number(intArg.split("=")[1]) || 10) : 10;
  return { daemon, reset, cycles, intervalSec };
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function readLocalState(): ForwardTestSessionState | null {
  if (!fs.existsSync(STATE_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) as ForwardTestSessionState;
  } catch {
    return null;
  }
}

function writeSnapshotFiles(state: ForwardTestSessionState, newTrades: ForwardTradeRecord[]) {
  const pretty = JSON.stringify(state, null, 2);
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, pretty);

  fs.mkdirSync(path.dirname(CF_DATA_PATH), { recursive: true });
  fs.writeFileSync(CF_DATA_PATH, pretty);

  fs.mkdirSync(path.dirname(PUBLIC_DATA_PATH), { recursive: true });
  fs.writeFileSync(PUBLIC_DATA_PATH, pretty);

  fs.mkdirSync(path.dirname(JSONL_LOG_PATH), { recursive: true });
  const summaryLine = JSON.stringify({
    recordType: "TICK",
    ts: state.lastTickAt,
    tickCount: state.tickCount,
    equityUsd: state.equityUsd,
    realizedPnlUsd: state.realizedPnlUsd,
    unrealizedPnlUsd: state.unrealizedPnlUsd,
    maxDrawdownPct: state.maxDrawdownPct,
    openExposurePct: state.openExposurePct,
    deskLocked: state.deskLocked,
    activeSources: state.activeSources,
    macroPhase: state.macroNews.phase,
    newTradesCount: newTrades.length,
    proofHash: state.proofHash,
  });
  fs.appendFileSync(JSONL_LOG_PATH, `${summaryLine}\n`);
  for (const t of newTrades) {
    fs.appendFileSync(JSONL_LOG_PATH, `${JSON.stringify({ recordType: "TRADE", ...t })}\n`);
  }
}

type NeonSql = ReturnType<typeof neon<false, false>>;

async function ensureNeonDeployments(sql: NeonSql, state: ForwardTestSessionState) {
  const users = (await sql`
    SELECT id FROM vetodesk_users WHERE LOWER(username) = 'nayrbryangaming' LIMIT 1
  `) as unknown as Array<{ id: string }>;
  if (users.length === 0) return;
  const userId = users[0].id;

  const existing = (await sql`
    SELECT strategy_id FROM vetodesk_bot_deployments WHERE user_id = ${userId}
  `) as unknown as Array<{ strategy_id: string }>;
  const have = new Set(existing.map((r) => r.strategy_id));

  for (const spec of PROMOTED_TIER1_CANDIDATES) {
    const rt = state.candidates.find((c) => c.spec.id === spec.id);
    const sig = rt?.signal ?? "DEMO_ARMED";
    if (have.has(spec.id)) {
      await sql`
        UPDATE vetodesk_bot_deployments
        SET last_signal = ${sig}, updated_at = NOW()
        WHERE user_id = ${userId} AND strategy_id = ${spec.id}
      `;
      continue;
    }
    const id = `bot_ft_${crypto.randomBytes(4).toString("hex")}`;
    await sql`
      INSERT INTO vetodesk_bot_deployments (
        id, user_id, binding_id, strategy_id, strategy_name, method, pair,
        timeframe, capital_usd, max_drawdown_cap_pct, status, backtest_return_pct,
        backtest_sharpe, last_signal
      )
      VALUES (
        ${id}, ${userId}, ${null}, ${spec.id}, ${spec.name}, ${spec.method},
        ${spec.symbols.join("/")}, ${spec.timeframe}, ${spec.allocatedUsd},
        ${spec.maxDrawdownCapPct}, 'ACTIVE', ${spec.backtestReturnPct},
        ${spec.backtestSharpe}, ${sig}
      )
    `;
  }
}

async function persistToNeon(
  sql: NeonSql,
  state: ForwardTestSessionState,
  newTrades: ForwardTradeRecord[]
) {
  await sql`
    INSERT INTO vetodesk_forward_sessions (
      id, mode, starting_capital_usd, equity_usd, realized_pnl_usd,
      unrealized_pnl_usd, max_drawdown_pct, tick_count, desk_locked,
      proof_hash, state_json, updated_at
    )
    VALUES (
      ${SESSION_ID}, ${state.mode}, ${state.startingCapitalUsd}, ${state.equityUsd},
      ${state.realizedPnlUsd}, ${state.unrealizedPnlUsd}, ${state.maxDrawdownPct},
      ${state.tickCount}, ${state.deskLocked}, ${state.proofHash},
      ${JSON.stringify(state)}::jsonb, NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      equity_usd = EXCLUDED.equity_usd,
      realized_pnl_usd = EXCLUDED.realized_pnl_usd,
      unrealized_pnl_usd = EXCLUDED.unrealized_pnl_usd,
      max_drawdown_pct = EXCLUDED.max_drawdown_pct,
      tick_count = EXCLUDED.tick_count,
      desk_locked = EXCLUDED.desk_locked,
      proof_hash = EXCLUDED.proof_hash,
      state_json = EXCLUDED.state_json,
      updated_at = NOW()
  `;

  for (const t of newTrades) {
    await sql`
      INSERT INTO vetodesk_forward_trades (
        id, session_id, candidate_id, symbol, action, side, price, exec_price,
        size_usd, spread_bps, slippage_bps, fee_usd, pnl_usd, guard_action,
        reason, trace_json, audit_hash
      )
      VALUES (
        ${t.id}, ${SESSION_ID}, ${t.candidateId}, ${t.symbol}, ${t.action}, ${t.side},
        ${t.price}, ${t.execPrice}, ${t.sizeUsd}, ${t.spreadBps}, ${t.slippageBps},
        ${t.feeUsd}, ${t.pnlUsd}, ${t.guardAction}, ${t.reason},
        ${JSON.stringify(t.sixGateTrace)}::jsonb, ${t.auditHash}
      )
      ON CONFLICT (id) DO NOTHING
    `;
  }

  const evtId = `evt_ft_${crypto.randomBytes(6).toString("hex")}`;
  const detail = `Forward test tick #${state.tickCount}: equity=$${state.equityUsd.toFixed(2)}, realized=$${state.realizedPnlUsd.toFixed(2)}, unrealized=$${state.unrealizedPnlUsd.toFixed(2)}, exposure=${state.openExposurePct}%, newTrades=${newTrades.length}, sources=${state.activeSources.join(",")}`;
  await sql`
    INSERT INTO vetodesk_audit_events (id, user_id, event_type, actor, detail, metadata_json)
    VALUES (
      ${evtId},
      ${null},
      'FORWARD_TEST_TICK',
      'FORWARD_RUNNER',
      ${detail},
      ${JSON.stringify({
        sessionId: SESSION_ID,
        tickCount: state.tickCount,
        equityUsd: state.equityUsd,
        proofHash: state.proofHash.slice(0, 16),
      })}::jsonb
    )
  `;

  await ensureNeonDeployments(sql, state);
}

async function main() {
  const { daemon, reset, cycles, intervalSec } = parseCliArgs(process.argv.slice(2));
  const localEnv = parseEnvFile(path.join(ROOT, ".env.local"));
  const dbUrl =
    process.env.NEON_DATABASE_URL ||
    process.env.DATABASE_URL ||
    localEnv.NEON_DATABASE_URL ||
    localEnv.DATABASE_URL ||
    "";
  const sql = dbUrl ? neon(dbUrl) : null;

  let currentState: ForwardTestSessionState | null = null;
  if (!reset && sql) {
    try {
      const rows = (await sql`
        SELECT state_json FROM vetodesk_forward_sessions WHERE id = ${SESSION_ID} LIMIT 1
      `) as unknown as Array<{ state_json: ForwardTestSessionState }>;
      if (rows.length > 0 && rows[0].state_json?.sessionId === SESSION_ID) {
        currentState = rows[0].state_json;
      }
    } catch {
      currentState = null;
    }
  }
  if (!reset && !currentState) {
    currentState = readLocalState();
  }
  if (!currentState) {
    currentState = createInitialForwardSession();
  }

  console.log(
    `Forward-Test Demo Engine started | mode=DEMO_PAPER_LIVE_MARKET | neon=${sql ? "CONNECTED" : "LOCAL_ONLY"} | cycles=${daemon ? "DAEMON" : cycles} | interval=${intervalSec}s | reset=${reset}`
  );

  let step = 0;
  while (step < cycles) {
    step++;
    const bundle = await fetchForwardMarketBundle();
    const { nextState, newTrades } = evaluateForwardTestTick(currentState, bundle, Date.now());
    currentState = nextState;
    writeSnapshotFiles(currentState, newTrades);

    if (sql) {
      await persistToNeon(sql, currentState, newTrades);
    }

    const activeSummary = currentState.candidates
      .map((c) => `${c.spec.id}:${c.signal}${c.position ? `($${c.position.sizeUsd})` : ""}`)
      .join(" | ");
    console.log(
      `[Tick #${currentState.tickCount}] ${currentState.lastTickAt} | eq=$${currentState.equityUsd.toFixed(2)} | rPnL=$${currentState.realizedPnlUsd.toFixed(2)} | uPnL=$${currentState.unrealizedPnlUsd.toFixed(2)} | exp=${currentState.openExposurePct}% | trades=${newTrades.length} | sources=${currentState.activeSources.join(",") || "NONE"} | arb=${currentState.solArbSnapshot.rawSolArbBps}bps | news=${currentState.macroNews.phase} | ${activeSummary}`
    );

    if (step < cycles) {
      await sleep(intervalSec * 1000);
    }
  }

  console.log(
    `Forward-Test complete | totalTicks=${currentState.tickCount} | equity=$${currentState.equityUsd.toFixed(2)} | proofHash=${currentState.proofHash}`
  );
}

main().catch((err) => {
  console.error("Forward-test runner failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
