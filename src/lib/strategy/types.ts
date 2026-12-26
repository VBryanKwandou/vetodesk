export type StrategyFamily =
  | "APOLLO_SMART_GRID"
  | "APOLLO_DCA_MARTINGALE_CAPPED"
  | "APOLLO_TRAILING_TP_BREAKOUT"
  | "BOLLINGER_RSI_MEAN_REVERSION"
  | "DUAL_EMA_TREND_RIDER"
  | "VWAP_ZSCORE_OSCILLATOR"
  | "VOLATILITY_TARGET_REBALANCER"
  | "REGIME_HYBRID_APOLLO_PRO";

export const STRATEGY_FAMILIES: readonly StrategyFamily[] = [
  "APOLLO_SMART_GRID",
  "APOLLO_DCA_MARTINGALE_CAPPED",
  "APOLLO_TRAILING_TP_BREAKOUT",
  "BOLLINGER_RSI_MEAN_REVERSION",
  "DUAL_EMA_TREND_RIDER",
  "VWAP_ZSCORE_OSCILLATOR",
  "VOLATILITY_TARGET_REBALANCER",
  "REGIME_HYBRID_APOLLO_PRO",
] as const;

export const FAMILY_LABELS: Record<StrategyFamily, string> = {
  APOLLO_SMART_GRID: "ApolloBot Smart Grid",
  APOLLO_DCA_MARTINGALE_CAPPED: "ApolloBot Capped DCA/Martingale",
  APOLLO_TRAILING_TP_BREAKOUT: "ApolloBot Trailing TP Breakout",
  BOLLINGER_RSI_MEAN_REVERSION: "Bollinger + RSI Mean Reversion",
  DUAL_EMA_TREND_RIDER: "Dual EMA Trend Rider",
  VWAP_ZSCORE_OSCILLATOR: "VWAP Z-Score Oscillator",
  VOLATILITY_TARGET_REBALANCER: "Volatility-Target Rebalancer",
  REGIME_HYBRID_APOLLO_PRO: "Regime Hybrid Apollo Pro",
};

export type ApertureStrategyFamily =
  | StrategyFamily
  | "MICROSTRUCTURE_FLOW_SCALPER"
  | "MTF_TREND_PULLBACK";

export const ALL_APERTURE_FAMILIES: readonly ApertureStrategyFamily[] = [
  ...STRATEGY_FAMILIES,
  "MICROSTRUCTURE_FLOW_SCALPER",
  "MTF_TREND_PULLBACK",
] as const;

export const APERTURE_FAMILY_LABELS: Record<ApertureStrategyFamily, string> = {
  ...FAMILY_LABELS,
  MICROSTRUCTURE_FLOW_SCALPER: "Microstructure Flow Scalper",
  MTF_TREND_PULLBACK: "MTF Trend Pullback",
};

export type StrategyTimeframe = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

export const STRATEGY_TIMEFRAMES: readonly StrategyTimeframe[] = [
  "1m",
  "5m",
  "15m",
  "1h",
  "4h",
  "1d",
] as const;

export const TIMEFRAME_LABELS: Record<StrategyTimeframe, string> = {
  "1m": "1m Scalping",
  "5m": "5m Intraday",
  "15m": "15m Momentum",
  "1h": "1h Swing",
  "4h": "4h Multi-Day",
  "1d": "1d Daily",
};

export interface ApertureStrategyRow {
  rank: number;
  id: string;
  family: ApertureStrategyFamily;
  timeframe: StrategyTimeframe;
  label: string;
  params: Record<string, number | string | boolean>;
  startingSol: number;
  endingSol: number;
  netReturnPct: number;
  buyHoldPct: number;
  alphaPct: number;
  isReturnPct: number;
  oosReturnPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  calmarRatio: number;
  profitFactor: number;
  winRatePct: number;
  tradeCount: number;
  feeDragSol: number;
  vetoDeskRiskCompliant: boolean;
  macroLongTermReturnPct: number | null;
  macroMaxDrawdownPct: number | null;
  macroSharpe: number | null;
  macroDays: number | null;
  frictionBps: number;
  survivalScore: number;
}

export interface ApertureTimeframeSummary {
  timeframe: StrategyTimeframe;
  barsAnalyzed: number;
  evaluatedCount: number;
  qualifiedCount: number;
  selectedCount: number;
  oosPositiveRatePct: number;
  vetoDeskCompliantRatePct: number;
  bestStrategyId: string | null;
  bestEndingSol: number;
  bestNetReturnPct: number;
  bestOosReturnPct: number;
  bestMaxDrawdownPct: number;
  macroSource: string | null;
  macroDays: number | null;
  macroBuyHoldPct: number | null;
}

export interface ApertureFamilySummary {
  family: ApertureStrategyFamily;
  selectedCount: number;
  avgReturnPct: number;
  bestStrategyId: string | null;
  bestEndingSol: number;
  bestTimeframe: StrategyTimeframe | null;
}

export interface ApertureLatencyProof {
  tickFilesSampled: number;
  sampledFiles: [string, string];
  totalSolTicksAnalyzed: number;
  spikeTicksFiltered: number;
  burstTriggersEvaluated: number;
  medianInterTickMs: number;
  p95TickRatePerSec: number;
  slippageByLatencyBps: {
    ms1: number;
    ms50: number;
    ms250: number;
    ms1000: number;
    ms5000: number;
  };
  p95SlippageBps: Record<string, number>;
  edgeAdvantage1msVs1000msBps: number;
  effectiveSlippage1msBps: number;
}

export interface ApertureMetadata {
  asset: string;
  mint: string;
  archiveSource: string;
  candleFilesDecoded: number;
  tickFilesTotal: number;
  raw1mBars: number;
  clean1mBars: number;
  sanitizedOutlierBars: number;
  windowStartIso: string;
  windowEndIso: string;
  apertureDays: number;
  startPriceUsd: number;
  endPriceUsd: number;
  buyHoldReturnPct: number;
  startingCapitalSol: number;
  totalStrategiesEvaluated: number;
  totalQualifiedSurvivors: number;
  selectedSurvivorsCount: number;
  vetoDeskCompliantInTop500: number;
  oosPositiveInTop500: number;
  computeTimeMs: number;
  archiveProofHash: string;
  generatedAt: string;
}

export interface Aperture500Report {
  metadata: ApertureMetadata;
  latencyProof: ApertureLatencyProof;
  timeframeSummary: ApertureTimeframeSummary[];
  familySummary: ApertureFamilySummary[];
  totalMatching?: number;
  strategies: ApertureStrategyRow[];
  executionRuntime?: string;
  cfColo?: string;
  vercelCpuSeconds?: number;
}
