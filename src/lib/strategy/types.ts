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

export type StrategyMethod =
  | "METEORA_DLMM_LP"
  | "SPOT"
  | "XSTOCKS"
  | "CROSSCHAIN"
  | "ARBITRAGE"
  | "BOT_ARBITRAGE"
  | "FUTURES_LONG_SHORT"
  | "DCA_FUTURES"
  | "DCA_SPOT"
  | "BOT_GRID"
  | "BOT_MARTINGALE"
  | "SPOT_GRID_BOT"
  | "FUTURES_GRID_LONG"
  | "FUTURES_GRID_SHORT"
  | "FUTURES_GRID_NEUTRAL";

export const STRATEGY_METHODS: readonly StrategyMethod[] = [
  "METEORA_DLMM_LP",
  "SPOT",
  "XSTOCKS",
  "CROSSCHAIN",
  "ARBITRAGE",
  "BOT_ARBITRAGE",
  "FUTURES_LONG_SHORT",
  "DCA_FUTURES",
  "DCA_SPOT",
  "BOT_GRID",
  "BOT_MARTINGALE",
  "SPOT_GRID_BOT",
  "FUTURES_GRID_LONG",
  "FUTURES_GRID_SHORT",
  "FUTURES_GRID_NEUTRAL",
] as const;

export const METHOD_LABELS: Record<StrategyMethod, string> = {
  METEORA_DLMM_LP: "Meteora DLMM LP",
  SPOT: "Spot",
  XSTOCKS: "xStocks (NVDAx/SPYx/TSLAx)",
  CROSSCHAIN: "Crosschain (WBTC/cbBTC/WETH)",
  ARBITRAGE: "Arbitrage (Basis/Peg)",
  BOT_ARBITRAGE: "Bot Arbitrage (1ms)",
  FUTURES_LONG_SHORT: "Futures Long / Short",
  DCA_FUTURES: "DCA Futures",
  DCA_SPOT: "DCA Spot",
  BOT_GRID: "Bot Grid (Adaptive)",
  BOT_MARTINGALE: "Bot Martingale (Capped)",
  SPOT_GRID_BOT: "Spot Grid Bot",
  FUTURES_GRID_LONG: "Futures Grid Long",
  FUTURES_GRID_SHORT: "Futures Grid Short",
  FUTURES_GRID_NEUTRAL: "Futures Grid Neutral",
};

export type StrategyDirectionMode =
  | "LONG_ONLY"
  | "SHORT_ONLY"
  | "LONG_SHORT"
  | "NEUTRAL"
  | "LP_CONCENTRATED";

export type PolicyTier =
  | "VETODESK_SPOT_COMPLIANT"
  | "FUTURES_REQUIRES_OPERATOR_UNLOCK";

export type ApertureStrategyFamily =
  | StrategyFamily
  | StrategyMethod
  | "MICROSTRUCTURE_FLOW_SCALPER"
  | "MTF_TREND_PULLBACK";

export const ALL_APERTURE_FAMILIES: readonly ApertureStrategyFamily[] = [
  ...STRATEGY_METHODS,
] as const;

export const APERTURE_FAMILY_LABELS: Record<string, string> = {
  ...FAMILY_LABELS,
  ...METHOD_LABELS,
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
  method: StrategyMethod;
  family: ApertureStrategyFamily;
  asset: string;
  directionMode: StrategyDirectionMode;
  leverage: number;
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
  fundingPaidSol: number;
  vetoDeskRiskCompliant: boolean;
  policyTier: PolicyTier;
  macroLongTermReturnPct: number | null;
  macroMaxDrawdownPct: number | null;
  macroSharpe: number | null;
  macroDays: number | null;
  frictionBps: number;
  survivalScore: number;
}

export interface ApertureMethodSummary {
  method: StrategyMethod;
  evaluatedCount: number;
  qualifiedCount: number;
  selectedCount: number;
  avgReturnPct: number;
  oosPositiveRatePct: number;
  spotCompliantCount: number;
  bestStrategyId: string | null;
  bestAsset: string | null;
  bestTimeframe: StrategyTimeframe | null;
  bestEndingSol: number;
  bestNetReturnPct: number;
  bestMaxDrawdownPct: number;
}

export interface ApertureAssetSummary {
  symbol: string;
  label: string;
  mint: string;
  category: string;
  raw1mBars: number;
  clean1mBars: number;
  closeSpikesSanitized: number;
  startPriceUsd: number;
  endPriceUsd: number;
  buyHoldReturnPct: number;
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
  methodsCoveredCount?: number;
  assetsCoveredCount?: number;
  vetoDeskCompliantInTop500: number;
  oosPositiveInTop500: number;
  computeTimeMs: number;
  archiveProofHash: string;
  generatedAt: string;
}

export interface Aperture500Report {
  metadata: ApertureMetadata;
  latencyProof: ApertureLatencyProof;
  assetSummary: ApertureAssetSummary[];
  methodSummary: ApertureMethodSummary[];
  timeframeSummary: ApertureTimeframeSummary[];
  familySummary: ApertureFamilySummary[];
  totalMatching?: number;
  strategies: ApertureStrategyRow[];
  executionRuntime?: string;
  cfColo?: string;
  vercelCpuSeconds?: number;
}

export interface JupiterQuoteTrial {
  label: string;
  pair: string;
  inAmountUi: number;
  outAmountUi: number;
  effectivePrice: number;
  priceImpactPct: number;
  slippageBps: number;
  routeLabels: string[];
  dexFilter: string | null;
  status: "LIVE" | "ERROR";
  latencyMs: number;
  swapInstructionsOk: boolean;
  swapProgramId: string | null;
  setupInstructionsCount: number;
  computeBudgetInstructionsCount: number;
  addressLookupTablesCount: number;
  swapIxLatencyMs: number | null;
  error?: string;
}

export interface DexPoolSnapshot {
  venue: string;
  poolAddress: string;
  pair: string;
  tvlUsd: number;
  volume24hUsd: number;
  fees24hUsd: number;
  feeBps: number;
  aprPct: number;
  currentPrice: number;
  latencyMs: number;
  status: "LIVE" | "ERROR";
}

export interface CexPerpSnapshot {
  venue: string;
  symbol: string;
  kind: "CEX_PERP" | "DEX_PERP" | "CEX_SPOT";
  bid: number;
  ask: number;
  mid: number;
  spreadBps: number;
  fundingRateBps8h: number | null;
  volume24hUsd: number | null;
  openInterestUsd: number | null;
  latencyMs: number;
  status: "LIVE" | "ERROR";
}

export interface ArbitrageSnapshot {
  venuesCompared: number;
  bestBuyVenue: string | null;
  bestBuyPrice: number;
  bestSellVenue: string | null;
  bestSellPrice: number;
  rawSpreadBps: number;
  estimatedFeesAndSlipBps: number;
  netArbBps: number;
  actionable: boolean;
}

export interface MethodTrialTicket {
  method: StrategyMethod;
  strategyId: string;
  timeframe: StrategyTimeframe;
  asset: string;
  venue: string;
  directionMode: StrategyDirectionMode;
  leverage: number;
  backtestNetReturnPct: number;
  backtestMaxDdPct: number;
  liveEntryPrice: number;
  paperAllocSol: number;
  stopPrice: number;
  takeProfitPrice: number;
  jitoSolRate: number | null;
  trialStatus: "PAPER_DRY_RUN_VERIFIED" | "REQUIRES_OPERATOR_FUTURES_UNLOCK";
}

export interface DevnetTrialReceipt {
  network: string;
  rpcHost: string;
  signerPubkey: string;
  ephemeralKeypair: boolean;
  balanceSol: number;
  slot: number;
  epoch: number;
  blockhash: string;
  feeLamports: number;
  memoProgramId: string;
  memoText: string;
  proofStatus: "CONFIRMED_ON_CHAIN" | "SIMULATED_ON_LIVE_DEVNET_RPC";
  txSignature: string | null;
  explorerUrl: string | null;
  simulationErr: string | null;
  simulationLogs?: string[];
  note: string;
}

export interface VenueTrialReport {
  generatedAt: string;
  computeTimeMs: number;
  apertureArchiveHash: string;
  strategiesReferenced: number;
  methodsCovered: number;
  trialHash: string;
  slippage1msBps: number;
  jupiterQuotes: JupiterQuoteTrial[];
  dexPools: DexPoolSnapshot[];
  cexPerpVenues: CexPerpSnapshot[];
  arbitrageSnapshot: ArbitrageSnapshot;
  methodTickets: MethodTrialTicket[];
  devnetTrial: DevnetTrialReceipt;
  liveRefreshed?: boolean;
  executionRuntime?: string;
  cfColo?: string;
  vercelCpuSeconds?: number;
}

export type Bot10YAssetClass =
  | "STABLECOINS"
  | "FOREX"
  | "METALS"
  | "EQUITIES_XSTOCKS"
  | "CRYPTO_MAJORS"
  | "MEMECOIN_MICIN";

export type Bot10YMode = "SPOT_1X_VETODESK" | "LONG_SHORT_PERP_FX";

export const BOT_ASSET_CLASS_LABELS: Record<Bot10YAssetClass, string> = {
  STABLECOINS: "Stablecoins",
  FOREX: "Forex",
  METALS: "Metals",
  EQUITIES_XSTOCKS: "Equities / xStocks",
  CRYPTO_MAJORS: "Crypto Majors",
  MEMECOIN_MICIN: "Memecoins (Micin)",
};

export interface Bot10YMonteCarlo {
  paths: number;
  medianReturnPct: number;
  p05ReturnPct: number;
  p95ReturnPct: number;
  p95MaxDdPct: number;
  p99MaxDdPct: number;
  ruinProbPct: number;
}

export interface Bot10YPairResult {
  sym: string;
  label: string;
  assetClass: Bot10YAssetClass;
  mode: Bot10YMode;
  bars: number;
  yearsCovered: number;
  firstDate: string;
  lastDate: string;
  feeBps: number;
  totalReturnPct: number;
  cagrPct: number;
  buyHoldReturnPct: number;
  buyHoldCagrPct: number;
  alphaPct: number;
  oosReturnPct: number;
  maxDrawdownPct: number;
  buyHoldMaxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  omegaRatio: number;
  ulcerIndex: number;
  psrPct: number;
  dsrPct: number;
  var95Pct: number;
  cvar95Pct: number;
  winRatePct: number;
  profitFactor: number;
  tradeCount: number;
  feeDragPct: number;
  fundingPaidPct: number;
  yearlyReturns: Record<string, number>;
  crisisMetrics: {
    covid2020: number | null;
    ftxBear2022: number | null;
    svbDepeg2023: number | null;
    cycle2025_2026: number | null;
  };
  monteCarlo: Bot10YMonteCarlo;
  latestSignal: {
    date: string;
    price: number;
    targetAlloc: number;
    reason: string;
    regime: string;
    garchVolAnnPct: number;
    hurst: number;
    ouZScore: number;
  };
  dataSource?: string;
  glitchesFixed?: number;
}

export interface Bot10YClassSummary {
  assetClass: Bot10YAssetClass;
  mode: Bot10YMode;
  pairCount: number;
  avgReturnPct: number;
  avgCagrPct: number;
  avgAlphaPct: number;
  avgMaxDdPct: number;
  avgBhMaxDdPct: number;
  avgSharpe: number;
  positivePairs: number;
  bestSym: string | null;
  bestReturnPct: number;
}

export interface Bot10YEquityPoint {
  date: string;
  strategyEq: number;
  buyHoldEq: number;
}

export interface Bot10YPortfolioSummary {
  mode: Bot10YMode;
  startDate: string;
  endDate: string;
  yearsCovered: number;
  startingCapitalUsd: number;
  endingStrategyUsd: number;
  endingBuyHoldUsd: number;
  totalReturnPct: number;
  buyHoldReturnPct: number;
  cagrPct: number;
  buyHoldCagrPct: number;
  maxDrawdownPct: number;
  buyHoldMaxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  monteCarlo: Bot10YMonteCarlo;
  monthlyCurve: Bot10YEquityPoint[];
}

export interface Bot10YReport {
  metadata: {
    botName: string;
    vercelComputePct: number;
    executionRuntime: string;
    modulesEmbedded: string[];
    totalPairsTested: number;
    totalRuns: number;
    assetClassesCovered: number;
    totalBarsAnalyzed: number;
    totalGlitchesFixed: number;
    computeTimeMs: number;
    backtest10yProofHash: string;
    generatedAt: string;
  };
  portfolios: Record<Bot10YMode, Bot10YPortfolioSummary>;
  classSummary: Record<Bot10YMode, Bot10YClassSummary[]>;
  pairs: Bot10YPairResult[];
  executionRuntime?: string;
  cfColo?: string;
  vercelCpuSeconds?: number;
}


export type StressCategory =
  | "FLASH_CRASH_BLACK_SWAN"
  | "LIQUIDITY_SWEEP"
  | "LONG_SHORT_SQUEEZE"
  | "PUMP_AND_DUMP"
  | "BIG_NEWS_NFP_CPI_FOMC";

export interface MtfCurvePoint {
  date: string;
  strategyEq: number;
  buyHoldEq: number;
  strategyDdPct: number;
  buyHoldDdPct: number;
}

export interface MtfTimeframeResult {
  timeframe: StrategyTimeframe;
  barsAnalyzed: number;
  startDate: string;
  endDate: string;
  yearsCovered: number;
  startingUsd: number;
  endingStrategyUsd: number;
  endingBuyHoldUsd: number;
  netReturnPct: number;
  cagrPct: number;
  buyHoldReturnPct: number;
  maxDrawdownPct: number;
  buyHoldMaxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  winRatePct: number;
  profitFactor: number;
  tradeCount: number;
  feeAndSlippageDragPct: number;
  guardsTriggeredCount: number;
  guardsBreakdown: {
    flashCrash: number;
    squeezeBlock: number;
    pumpDumpKill: number;
    sweepDetected: number;
    sweepAvoidedStop: number;
    newsPreTrim: number;
    newsShockPause: number;
  };
  monthlyCurve: MtfCurvePoint[];
}

export interface MtfMultiAssetRow {
  sym: string;
  label: string;
  assetClass: string;
  timeframe: string;
  barsAnalyzed: number;
  startDate: string;
  endDate: string;
  yearsCovered: number;
  netReturnPct: number;
  buyHoldReturnPct: number;
  maxDrawdownPct: number;
  buyHoldMaxDrawdownPct: number;
  sharpeRatio: number;
  guardsTriggeredCount: number;
}

export interface StressOutcomeMetrics {
  returnPct: number;
  maxDrawdownPct: number;
  endingUsd: number;
  guardsTriggered: number;
  survived: boolean;
  liquidated: boolean;
}

export interface StressTestRow {
  id: string;
  category: StressCategory;
  title: string;
  asset: string;
  source: string;
  barsTested: number;
  buyHoldReturnPct: number;
  baseline: StressOutcomeMetrics;
  protected: StressOutcomeMetrics;
  ddSavedPct: number;
  verdict: "PASS" | "WARN";
}

export interface NewsWindowMatrixRow {
  eventType: "NFP" | "CPI" | "FOMC";
  phase: "PRE_NEWS" | "SHOCK" | "POST_NEWS";
  windowLabel: string;
  barsAnalyzed: number;
  avgBarVolatilityBps: number;
  baselineAvgReturnBpsPerBar: number;
  shieldAvgReturnBpsPerBar: number;
  shieldAction: string;
  volatilityReductionPct: number;
}

export interface MtfStressReport {
  metadata: {
    archiveSource: string;
    primaryAsset: string;
    btcMonthsLoaded: number;
    totalBtc1mBars: number;
    startDate: string;
    endDate: string;
    yearsCovered: number;
    newsEventsInCalendar: number;
    newsBarsAnalyzedBtc1m: number;
    eurNewsShockBarsChecked: Record<string, number>;
    totalStressScenarios: number;
    passedStressScenarios: number;
    computeTimeMs: number;
    vercelComputePct: number;
    generatedAt: string;
    proofHash: string;
  };
  timeframes: MtfTimeframeResult[];
  multiAssetSummary: MtfMultiAssetRow[];
  stressTests: StressTestRow[];
  newsMatrix: NewsWindowMatrixRow[];
}
