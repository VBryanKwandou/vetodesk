# VetoDesk — Six-Agent Controlled Trading Desk (`GROK_TRADING_DESK`)

VetoDesk coordinates a six-agent decision clearinghouse designed to prevent any single agent from discovering, analyzing, sizing, approving, and executing a trade on its own. Doing nothing is explicitly treated as a valid outcome.

## Six Isolated Agents (`SCOUT -> ANALYST -> SKEPTIC -> RISK -> EXECUTOR -> LOGGER`)

1. **SCOUT (`src/lib/desk/agents/scout.ts`)**: Monitors operator-approved spot pairs across Coinbase Exchange, Kraken, and CoinGecko for cross-venue dislocations, directional moves, and spread anomalies. Writes candidate JSON files into `GROK_TRADING_DESK/INBOX/`. Cannot analyze, size, approve, or execute.
2. **ANALYST (`src/lib/desk/agents/analyst.ts`)**: Investigates each `INBOX` setup using live multi-venue quotes, recording both supporting and conflicting evidence (never hidden) and exact invalidation conditions in `GROK_TRADING_DESK/RESEARCH/`. Rejects immediately if fewer than two independent venues respond.
3. **SKEPTIC (`src/lib/desk/agents/skeptic.ts`)**: Audits every thesis across nine adversarial checks (stale data, thin liquidity, abnormal spreads, slippage, venue concentration, manipulation basis, circular feeds, contradictions, priced-in moves) and outputs `CHALLENGED`, `REJECTED`, or `CLEARED`.
4. **RISK (`src/lib/desk/agents/risk.ts`)**: Evaluates only `CLEARED` setups under hard operator limits (0.50% max risk per trade, 1.50% daily loss auto-lock, 15.0% max exposure, 1x spot only) and seals `TradeTicket` proposals in `GROK_TRADING_DESK/TICKETS/` with a SHA-256 `integrityHash`.
5. **EXECUTOR (`src/lib/desk/agents/executor.ts`)**: Verifies all 8 mandatory ticket fields, 4-stage pipeline trace, TTL, SHA-256 checksum, and explicit operator confirmation before recording a `PAPER_DRY_RUN` fill in `GROK_TRADING_DESK/POSITIONS/`. Returns modified, expired, or unverified tickets to `RISK` without retrying blindly.
6. **LOGGER (`src/lib/desk/agents/logger.ts`)**: Writes append-only 10-field records into `GROK_TRADING_DESK/AUDIT_LOG/` and daily summaries into `GROK_TRADING_DESK/DAILY_REPORTS/`. No historical record can be overwritten or deleted, and a secret-guard blocks credentials/seeds from ever being written.

## Operator Startup Limits (`GROK_TRADING_DESK/operator-policy.json`)

- **Allowed Markets**: `BTC-USD`, `ETH-USD`, `SOL-USD`, `AVAX-USD`, `LINK-USD`, `SUI-USD` (Spot only)
- **Approved Data Sources**: Coinbase Exchange Public REST, Kraken Public Spot REST, CoinGecko Public API, optional Binance Spot reference, Solana Devnet JSON-RPC
- **Maximum Risk / Trade**: `0.50%` (`$500` on `$100,000` paper capital)
- **Daily Loss Limit**: `1.50%` (`$1,500` -> automatic `LOCKED` halt until operator restart)
- **Maximum Total Exposure**: `15.0%` (`$15,000`, max 3 concurrent positions, `$5,000` per asset)
- **Leverage**: Forbidden (`1x` spot only)
- **Approval Method**: Explicit operator confirmation per ticket + mandatory **Take Over** boundary for credentials, 2FA, withdrawals, or live orders
- **Trading Hours**: `24/7` UTC continuous spot monitoring
- **Immediate Stop Conditions**: Quote age `> 60s`, `< 2` live venues, spread `> 25 bps` (BTC/ETH) or `> 45 bps` (alts), estimated slippage `> 30 bps`, expired TTL (`15m`), or missing fields

## Local Development & Verification

```bash
npm install
npm test
npm run seed
npm run lint
npm run build
npm run dev
```

## Security & Secret Policy

- Execution runs strictly in `PAPER_DRY_RUN` mode.
- Never commit `.env`, API keys, private keys, wallet seeds, or one-time codes.
- Solana Devnet audit anchoring uses `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` payloads verified via live Devnet JSON-RPC (`https://api.devnet.solana.com`) and optional browser wallet signing (`window.solana`).
