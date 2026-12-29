import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { neon } from "@neondatabase/serverless";

function parseEnvFile(filePath) {
  const map = {};
  if (!fs.existsSync(filePath)) return map;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.+)$/);
    if (m) map[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return map;
}

function hashPasswordPbkdf2(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(password, salt, 100_000, 32, "sha256");
  return { saltHex: salt.toString("hex"), hashHex: hash.toString("hex") };
}

async function main() {
  const root = process.cwd();
  const localEnv = parseEnvFile(path.join(root, ".env.local"));
  const dbUrl =
    process.env.NEON_DATABASE_URL ||
    process.env.DATABASE_URL ||
    localEnv.NEON_DATABASE_URL ||
    localEnv.DATABASE_URL;

  if (!dbUrl) {
    throw new Error("Missing NEON_DATABASE_URL or DATABASE_URL.");
  }

  const sql = neon(dbUrl);

  // 1. Create tables idempotently
  await sql`
    CREATE TABLE IF NOT EXISTS vetodesk_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'OPERATOR',
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_login_at TIMESTAMPTZ
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS vetodesk_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES vetodesk_users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      user_agent TEXT
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_vetodesk_sessions_user ON vetodesk_sessions(user_id)`;

  await sql`
    CREATE TABLE IF NOT EXISTS vetodesk_exchange_bindings (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES vetodesk_users(id) ON DELETE CASCADE,
      exchange_id TEXT NOT NULL,
      exchange_name TEXT NOT NULL,
      category TEXT NOT NULL,
      label TEXT NOT NULL,
      auth_mode TEXT NOT NULL,
      api_key_masked TEXT NOT NULL,
      encrypted_payload_b64 TEXT NOT NULL,
      encryption_iv_b64 TEXT NOT NULL,
      permissions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      status TEXT NOT NULL DEFAULT 'PENDING',
      last_balance_usd DOUBLE PRECISION,
      last_verified_at TIMESTAMPTZ,
      last_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_vetodesk_bindings_user ON vetodesk_exchange_bindings(user_id)`;

  await sql`
    CREATE TABLE IF NOT EXISTS vetodesk_bot_deployments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES vetodesk_users(id) ON DELETE CASCADE,
      binding_id TEXT REFERENCES vetodesk_exchange_bindings(id) ON DELETE SET NULL,
      strategy_id TEXT NOT NULL,
      strategy_name TEXT NOT NULL,
      method TEXT NOT NULL,
      pair TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      capital_usd DOUBLE PRECISION NOT NULL,
      max_drawdown_cap_pct DOUBLE PRECISION NOT NULL DEFAULT 12.0,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      backtest_return_pct DOUBLE PRECISION,
      backtest_sharpe DOUBLE PRECISION,
      last_signal TEXT DEFAULT 'NEUTRAL',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_vetodesk_bots_user ON vetodesk_bot_deployments(user_id)`;

  await sql`
    CREATE TABLE IF NOT EXISTS vetodesk_audit_events (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES vetodesk_users(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      actor TEXT NOT NULL,
      detail TEXT NOT NULL,
      metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_vetodesk_audit_created ON vetodesk_audit_events(created_at DESC)`;

  await sql`
    CREATE TABLE IF NOT EXISTS vetodesk_forward_sessions (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      starting_capital_usd DOUBLE PRECISION NOT NULL,
      equity_usd DOUBLE PRECISION NOT NULL,
      realized_pnl_usd DOUBLE PRECISION NOT NULL,
      unrealized_pnl_usd DOUBLE PRECISION NOT NULL,
      max_drawdown_pct DOUBLE PRECISION NOT NULL,
      tick_count INTEGER NOT NULL DEFAULT 0,
      desk_locked BOOLEAN NOT NULL DEFAULT FALSE,
      proof_hash TEXT NOT NULL,
      state_json JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS vetodesk_forward_trades (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      candidate_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      action TEXT NOT NULL,
      side TEXT NOT NULL,
      price DOUBLE PRECISION NOT NULL,
      exec_price DOUBLE PRECISION NOT NULL,
      size_usd DOUBLE PRECISION NOT NULL,
      spread_bps DOUBLE PRECISION NOT NULL,
      slippage_bps DOUBLE PRECISION NOT NULL,
      fee_usd DOUBLE PRECISION NOT NULL,
      pnl_usd DOUBLE PRECISION NOT NULL,
      guard_action TEXT NOT NULL,
      reason TEXT NOT NULL,
      trace_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      audit_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_vetodesk_fwd_trades_session ON vetodesk_forward_trades(session_id, created_at DESC)`;

  // 2. Upsert operator user ONLY when supplied via environment variables (no hardcoded passwords)
  const seedUser = (process.env.SEED_OPERATOR_USERNAME || "").trim();
  const seedPass = process.env.SEED_OPERATOR_PASSWORD || "";
  let operatorId = null;

  if (seedUser && seedPass) {
    const existing = await sql`
      SELECT id FROM vetodesk_users WHERE LOWER(username) = LOWER(${seedUser}) LIMIT 1
    `;
    const { saltHex, hashHex } = hashPasswordPbkdf2(seedPass);
    if (existing.length > 0) {
      operatorId = existing[0].id;
      await sql`
        UPDATE vetodesk_users
        SET password_salt = ${saltHex}, password_hash = ${hashHex}, display_name = ${seedUser}
        WHERE id = ${operatorId}
      `;
      console.log(`Updated operator credentials for ${seedUser} (id=${operatorId}).`);
    } else {
      operatorId = `usr_${crypto.randomBytes(6).toString("hex")}`;
      await sql`
        INSERT INTO vetodesk_users (id, username, display_name, role, password_salt, password_hash)
        VALUES (${operatorId}, ${seedUser}, ${seedUser}, 'CHIEF_OPERATOR', ${saltHex}, ${hashHex})
      `;
      console.log(`Created operator user ${seedUser} (id=${operatorId}).`);
    }

    await sql`
      INSERT INTO vetodesk_audit_events (id, user_id, event_type, actor, detail)
      VALUES (
        ${`evt_${crypto.randomBytes(6).toString("hex")}`},
        ${operatorId},
        'SCHEMA_INIT',
        'INIT_SCRIPT',
        ${`Neon schema initialized and operator ${seedUser} provisioned with PBKDF2-HMAC-SHA256 (100k iterations).`}
      )
    `;

    // 3. Seed 3 starter bot deployments if user has zero bot deployments yet
    const botCountRows = await sql`
      SELECT COUNT(*)::int AS cnt FROM vetodesk_bot_deployments WHERE user_id = ${operatorId}
    `;
    if ((botCountRows[0]?.cnt ?? 0) === 0) {
      const starters = [
        {
          id: `bot_seed_${crypto.randomBytes(4).toString("hex")}`,
          strategyId: "BOT10Y-COMPOSITE-SPOT1X",
          strategyName: "10Y Multi-Asset Quant Portfolio (25 Pairs)",
          method: "QUANT_10Y",
          pair: "MULTI-25/USD",
          timeframe: "1d",
          capitalUsd: 25000,
          maxDdCap: 8.0,
          status: "ACTIVE",
          ret: 91.14,
          sharpe: 1.46,
          signal: "LONG",
        },
        {
          id: `bot_seed_${crypto.randomBytes(4).toString("hex")}`,
          strategyId: "AP500-METEORA-DLMM-001",
          strategyName: "Aperture 1ms Meteora DLMM LP Yield",
          method: "DLMM_LP",
          pair: "SOL/USDC",
          timeframe: "15m",
          capitalUsd: 10000,
          maxDdCap: 10.0,
          status: "ACTIVE",
          ret: 57.46,
          sharpe: 2.12,
          signal: "LP_ACTIVE",
        },
        {
          id: `bot_seed_${crypto.randomBytes(4).toString("hex")}`,
          strategyId: "AP500-CEX-DEX-ARB-004",
          strategyName: "Solana Cross-Venue CEX-DEX Spread Arb",
          method: "ARBITRAGE",
          pair: "SOL/USDT",
          timeframe: "1m",
          capitalUsd: 15000,
          maxDdCap: 4.0,
          status: "PAUSED",
          ret: 18.42,
          sharpe: 2.64,
          signal: "WATCHING",
        },
      ];
      for (const b of starters) {
        await sql`
          INSERT INTO vetodesk_bot_deployments (
            id, user_id, binding_id, strategy_id, strategy_name, method, pair,
            timeframe, capital_usd, max_drawdown_cap_pct, status, backtest_return_pct,
            backtest_sharpe, last_signal
          )
          VALUES (
            ${b.id}, ${operatorId}, ${null}, ${b.strategyId}, ${b.strategyName},
            ${b.method}, ${b.pair}, ${b.timeframe}, ${b.capitalUsd}, ${b.maxDdCap},
            ${b.status}, ${b.ret}, ${b.sharpe}, ${b.signal}
          )
        `;
      }
      console.log(`Seeded ${starters.length} default bot deployments for ${seedUser}.`);
    }
  }

  // 4. Print table row counts (no sensitive values)
  const dbInfo = await sql`SELECT current_database() AS db_name, NOW() AS server_time`;
  const [uCnt, sCnt, bCnt, botCnt, aCnt, fsCnt, ftCnt] = await Promise.all([
    sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_users`,
    sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_sessions`,
    sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_exchange_bindings`,
    sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_bot_deployments`,
    sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_audit_events`,
    sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_forward_sessions`,
    sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_forward_trades`,
  ]);

  console.log(
    JSON.stringify(
      {
        status: "OK",
        database: dbInfo[0].db_name,
        serverTime: dbInfo[0].server_time,
        counts: {
          vetodesk_users: uCnt[0].cnt,
          vetodesk_sessions: sCnt[0].cnt,
          vetodesk_exchange_bindings: bCnt[0].cnt,
          vetodesk_bot_deployments: botCnt[0].cnt,
          vetodesk_audit_events: aCnt[0].cnt,
          vetodesk_forward_sessions: fsCnt[0].cnt,
          vetodesk_forward_trades: ftCnt[0].cnt,
        },
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Neon schema init failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
