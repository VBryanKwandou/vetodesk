# GROK_TRADING_DESK Shared Workspace

Append-only, timestamped decision workspace for the six-agent VetoDesk trading team (`SCOUT -> ANALYST -> SKEPTIC -> RISK -> EXECUTOR -> LOGGER`).

## Directory Structure
1. `INBOX/` — New candidate setups surfaced by `SCOUT`.
2. `RESEARCH/` — Market evidence and cross-venue verification memos compiled by `ANALYST`.
3. `TICKETS/` — Complete, SHA-256 signed trade proposals sized by `RISK` awaiting or cleared by operator approval.
4. `REJECTED/` — Declined, challenged-to-halt, vetoed, and expired setups from `ANALYST`, `SKEPTIC`, `RISK`, or operator.
5. `POSITIONS/` — Paper-executed positions opened and closed by `EXECUTOR`.
6. `AUDIT_LOG/` — Append-only decision records written by `LOGGER` (all 10 mandatory fields).
7. `DAILY_REPORTS/` — End-of-day summaries compiled by `LOGGER`.

## Security & Integrity Invariants
- Never overwrite earlier decisions; every decision creates a unique timestamped JSON artifact.
- Never store passwords, API keys, wallet seeds, private keys, or one-time codes inside this workspace.
- No agent may skip a stage or approve its own work.
