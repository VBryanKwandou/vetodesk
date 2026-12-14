# VetoDesk — Clearinghouse Ledger Design System

## 1. Aesthetic Direction
VetoDesk uses an institutional **Clearinghouse Ledger** aesthetic built around clarity, structural hierarchy, and verifiable evidence. Light mode uses editorial alabaster paper (`#F7F5F0`) with crisp ink (`#141518`) and 1px hairline borders. Dark mode uses obsidian desk (`#0E1013`) with warm off-white ink (`#F3F1EC`).

## 2. Three-Layer Token Architecture
- **Layer 1 (Primitives)**: Neutral warm stone scale, deep charcoal ink, terracotta action color, and distinct semantic data tones.
- **Layer 2 (Semantics)**: `--bg`, `--surface`, `--sunken`, `--raised`, `--ink`, `--ink-muted`, `--border`, `--accent`, `--accent-ink`, `--status-cleared`, `--status-challenged`, `--status-rejected`, `--status-locked`, `--status-solana`.
- **Layer 3 (Components)**: `--card-radius`, `--pill-radius`, `--btn-radius`, `--shadow-resting`, `--focus-ring`.

## 3. Color Separation Rule
- Primary interactive CTA accent (`#C84B24` light / `#E8633A` dark) is strictly reserved for primary operator actions.
- Semantic data colors (`CLEARED` emerald, `CHALLENGED` ochre, `REJECTED` crimson, `SOLANA` cobalt) never double as CTA button fills.
- Minimum contrast ratio: 4.5:1 for normal text, 3:1 for large display headings.

## 4. Typography
- **Display / Headings**: `Space Grotesk` (weights 500, 600, 700), tight tracking on Latin headings; relaxed tracking/line-height (`1.28`) for CJK (`ja`).
- **Body / UI**: `Plus Jakarta Sans` (weights 400, 500, 600), readable line length `60–75ch`.
- **Numeric / Ledger / Hashes**: `JetBrains Mono` with `font-variant-numeric: tabular-nums` on all prices, basis bps, risk limits, P&L, and timestamps.

## 5. Differentiated Radii & Motion
- Containers/ledgers: `10px` (`--radius-card`)
- Action buttons & inputs: `6px` (`--radius-control`)
- Status badges & tags: `999px` (`--radius-pill`)
- Motion curves: `--ease-standard: cubic-bezier(0.22, 1, 0.36, 1)`, `--ease-snap: cubic-bezier(0.2, 0, 0, 1)`. Animate only `transform` and `opacity`. Full `prefers-reduced-motion: reduce` support.
- 3D WebGL Conduit (`ThreeSixGateConduit.tsx`): visualizes the 6 sequential gates (`SCOUT -> ANALYST -> SKEPTIC -> RISK -> EXECUTOR -> LOGGER`), pauses when offscreen or tab is hidden, and loads dynamically with a fixed-height placeholder to prevent CLS.

## 6. Anti-AI-Slop Checklist
- Zero emojis in UI, code, or logs; all icons rendered via `lucide-react`.
- Zero purple-blue hero gradients, zero uniform 3-card generic grids, zero glow shadows.
- All 5 UI states explicitly handled: empty, loading, error, partial, and success.
