export type ForwardCandidateId = "FT-01" | "FT-02" | "FT-03" | "FT-04" | "FT-05";
export type VetoedGroupId = "VETO-01" | "VETO-02" | "VETO-03";

export interface ForwardCandidateSpec {
  id: ForwardCandidateId;
  name: string;
  method: string;
  symbols: string[];
  timeframe: string;
  allocatedUsd: number;
  maxDrawdownCapPct: number;
  backtestReturnPct: number;
  backtestMaxDdPct: number;
  backtestSharpe: number;
  description: string;
}

export interface VetoedGroupSpec {
  id: VetoedGroupId;
  name: string;
  symbols: string[];
  timeframe: string;
  allocatedUsd: 0;
  status: "VETOED_BLOCKED";
  backtestEvidence: string;
  requiredRedesign: string;
}

export interface ForwardCandle {
  tsMs: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface ForwardMarketQuote {
  sym: string;
  price: number;
  bid: number;
  ask: number;
  spreadBps: number;
  venue: string;
  latencyMs: number;
}

export interface ForwardMeteoraPool {
  address: string;
  pair: string;
  price: number;
  tvlUsd: number;
  volume24hUsd: number;
  aprPct: number;
  feeBps: number;
}

export interface ForwardSolVenuePrice {
  venue: string;
  price: number;
}

export type ForwardFetchMode = "FAST_O1" | "DEEP_SYNC";
export type ForwardTriggerSource =
  | "CF_CRON_2M"
  | "BROWSER_URGENT"
  | "OPERATOR_MANUAL"
  | "LOCAL_DAEMON";

export interface OnlineAssetIndicators {
  kalmanLevel: number;
  kalmanVelocity: number;
  kalmanVar: number;
  garchVar: number;
  garchAnnVolPct: number;
  ema20_1h: number;
  ema50_1h: number;
  ema20_4h: number;
  ema50_4h: number;
  atr14_1h: number;
  atr14_4h: number;
  rollingLow20: number;
  rollingHigh20: number;
  prevPrice: number;
  ret1: number;
  ret3: number;
  lastCandleSyncAt: string | null;
  outlierRejectedCount: number;
}

export interface ForwardComputeBudget {
  cronSchedule: "*/2 * * * *";
  plannedCronCallsPer24h: number;
  cfDailyQuotaLimit: number;
  dailyDateUtc: string;
  dailyWorkerCalls: number;
  dailyScheduledCalls: number;
  dailyUrgentCalls: number;
  cfComputeUsagePct: number;
  kvWritesPerDay: 0;
  lastTickCpuMs: number;
  avgTickCpuMs: number;
  maxTickCpuMs: number;
  fastPathTicks: number;
  deepSyncTicks: number;
  lastFetchMode: ForwardFetchMode;
  lastTriggerSource: ForwardTriggerSource;
  actionLatencyMode: string;
}

export interface ForwardMarketBundle {
  fetchedAt: string;
  elapsedMs: number;
  fetchMode?: ForwardFetchMode;
  quotes: Record<string, ForwardMarketQuote>;
  venueQuotesBySym?: Record<string, ForwardSolVenuePrice[]>;
  candles1h: Record<string, ForwardCandle[]>;
  candles4h: Record<string, ForwardCandle[]>;
  solPricesByVenue: ForwardSolVenuePrice[];
  rawSolArbBps: number;
  arbBuyVenue: string | null;
  arbSellVenue: string | null;
  meteoraPool: ForwardMeteoraPool | null;
  activeSources: string[];
}

export interface ForwardPositionState {
  candidateId: ForwardCandidateId;
  symbol: string;
  direction: "LONG" | "LP_ACTIVE" | "FLAT";
  units: number;
  entryPrice: number;
  markPrice: number;
  sizeUsd: number;
  stopPrice: number;
  takeProfitPrice: number;
  openedAt: string;
  unrealizedPnlUsd: number;
  accruedLpFeesUsd: number;
}

export interface ForwardCandidateRuntime {
  spec: ForwardCandidateSpec;
  status: "ACTIVE" | "SHIELDED" | "LOCKED";
  lastPrice: number;
  lastSpreadBps: number;
  signal: string;
  regime: string;
  guardAction: string;
  sixGateOutcome: string;
  position: ForwardPositionState | null;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  tradesCount: number;
  winsCount: number;
  guardsTriggeredCount: number;
  volScalar?: number;
  kalmanVelocityPct?: number;
  garchAnnVolPct?: number;
  trailingStopActive?: boolean;
  lastUpdatedAt: string;
}

export type ForwardTradeAction =
  | "OPEN_LONG"
  | "CLOSE_LONG"
  | "SCALE_IN"
  | "TRAIL_STOP"
  | "OPEN_LP"
  | "ACCRUE_LP"
  | "REBALANCE_LP"
  | "ARB_FILL"
  | "GUARD_BLOCK"
  | "OUTLIER_REJECTED"
  | "VETO_HOLD"
  | "DESK_LOCKED";

export interface ForwardTradeRecord {
  id: string;
  ts: string;
  candidateId: string;
  symbol: string;
  action: ForwardTradeAction;
  side: "BUY" | "SELL" | "LP" | "ARB" | "NONE";
  price: number;
  execPrice: number;
  sizeUsd: number;
  spreadBps: number;
  slippageBps: number;
  feeUsd: number;
  pnlUsd: number;
  guardAction: string;
  sixGateTrace: Record<string, string>;
  reason: string;
  auditHash: string;
}

export interface ForwardTickPoint {
  ts: string;
  equityUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  drawdownPct: number;
  openExposurePct: number;
  btcPrice: number;
  solPrice: number;
}

export interface ForwardMacroNewsStatus {
  active: boolean;
  phase: "NORMAL" | "PRE_NEWS" | "SHOCK" | "POST_NEWS";
  eventType: "NFP" | "CPI" | "FOMC" | null;
  spreadMultiplier: number;
  eventIsoDate: string | null;
  nextEventType: "NFP" | "CPI" | "FOMC" | null;
  nextEventIsoDate: string | null;
}

export interface ForwardArbSnapshot {
  venuesCompared: number;
  rawSolArbBps: number;
  estimatedCostBps: number;
  netArbBps: number;
  arbBuyVenue: string | null;
  arbSellVenue: string | null;
  actionable: boolean;
  solPricesByVenue: ForwardSolVenuePrice[];
}

export interface ForwardTestSessionState {
  sessionId: string;
  mode: "DEMO_PAPER_LIVE_MARKET";
  realMoneyAtRiskUsd: 0;
  exchangeLoginRequired: false;
  startingCapitalUsd: 100000;
  equityUsd: number;
  peakEquityUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  maxDrawdownPct: number;
  dailyPnlPct: number;
  openExposureUsd: number;
  openExposurePct: number;
  deskLocked: boolean;
  lockReason: string | null;
  tickCount: number;
  startedAt: string;
  lastTickAt: string;
  macroNews: ForwardMacroNewsStatus;
  activeSources: string[];
  solArbSnapshot: ForwardArbSnapshot;
  meteoraSnapshot: ForwardMeteoraPool | null;
  candidates: ForwardCandidateRuntime[];
  vetoedGroups: VetoedGroupSpec[];
  equityCurve: ForwardTickPoint[];
  recentTrades: ForwardTradeRecord[];
  onlineIndicators?: Record<string, OnlineAssetIndicators>;
  lastCandleSyncAt?: string | null;
  computeBudget?: ForwardComputeBudget;
  proofHash: string;
}
