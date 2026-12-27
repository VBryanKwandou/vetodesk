// 25-instrument 10-year multi-asset universe spanning Stablecoins, Forex, Metals, Equities/xStocks,
// Crypto Majors, and Memecoins ("Micin").

export const ASSET_CLASSES = [
  "STABLECOINS",
  "FOREX",
  "METALS",
  "EQUITIES_XSTOCKS",
  "CRYPTO_MAJORS",
  "MEMECOIN_MICIN",
];

export const ASSET_CLASS_LABELS = {
  STABLECOINS: "Stablecoins",
  FOREX: "Forex",
  METALS: "Metals",
  EQUITIES_XSTOCKS: "Equities / xStocks",
  CRYPTO_MAJORS: "Crypto Majors",
  MEMECOIN_MICIN: "Memecoins (Micin)",
};

export const UNIVERSE_10Y = [
  // STABLECOINS (3) — depeg capture via Ornstein-Uhlenbeck mean reversion
  { sym: "USDC", yahoo: "USDC-USD", assetClass: "STABLECOINS", label: "USDC/USD", feeBps: 2.0, periodsPerYear: 365, targetVol: 0.04, maxAlloc: 0.9, depegFloor: 0.9965, isStable: true, fundingBpsDay: 0.5 },
  { sym: "USDT", yahoo: "USDT-USD", assetClass: "STABLECOINS", label: "USDT/USD", feeBps: 2.0, periodsPerYear: 365, targetVol: 0.04, maxAlloc: 0.9, depegFloor: 0.996, isStable: true, fundingBpsDay: 0.5 },
  { sym: "DAI", yahoo: "DAI-USD", assetClass: "STABLECOINS", label: "DAI/USD", feeBps: 2.5, periodsPerYear: 365, targetVol: 0.05, maxAlloc: 0.85, depegFloor: 0.995, isStable: true, fundingBpsDay: 0.5 },

  // FOREX (6) — G10 FX pairs (institutional 1.5 bps friction, 252 trading days/yr)
  { sym: "EURUSD", yahoo: "EURUSD=X", frankfurter: "EUR", assetClass: "FOREX", label: "EUR/USD", feeBps: 1.5, periodsPerYear: 252, targetVol: 0.1, maxAlloc: 0.9, fundingBpsDay: 0.3 },
  { sym: "GBPUSD", yahoo: "GBPUSD=X", frankfurter: "GBP", assetClass: "FOREX", label: "GBP/USD", feeBps: 1.5, periodsPerYear: 252, targetVol: 0.11, maxAlloc: 0.9, fundingBpsDay: 0.3 },
  { sym: "USDJPY", yahoo: "JPY=X", frankfurter: "JPY", assetClass: "FOREX", label: "USD/JPY", feeBps: 1.5, periodsPerYear: 252, targetVol: 0.11, maxAlloc: 0.9, fundingBpsDay: 0.3 },
  { sym: "AUDUSD", yahoo: "AUDUSD=X", frankfurter: "AUD", assetClass: "FOREX", label: "AUD/USD", feeBps: 1.8, periodsPerYear: 252, targetVol: 0.12, maxAlloc: 0.85, fundingBpsDay: 0.3 },
  { sym: "USDCHF", yahoo: "CHF=X", frankfurter: "CHF", assetClass: "FOREX", label: "USD/CHF", feeBps: 1.8, periodsPerYear: 252, targetVol: 0.1, maxAlloc: 0.85, fundingBpsDay: 0.3 },
  { sym: "EURJPY", yahoo: "EURJPY=X", assetClass: "FOREX", label: "EUR/JPY", feeBps: 2.0, periodsPerYear: 252, targetVol: 0.12, maxAlloc: 0.85, fundingBpsDay: 0.3 },

  // METALS (2)
  { sym: "XAUUSD", yahoo: "GC=F", assetClass: "METALS", label: "XAU/USD (Gold)", feeBps: 3.0, periodsPerYear: 252, targetVol: 0.16, maxAlloc: 0.9, fundingBpsDay: 0.8 },
  { sym: "XAGUSD", yahoo: "SI=F", assetClass: "METALS", label: "XAG/USD (Silver)", feeBps: 3.5, periodsPerYear: 252, targetVol: 0.24, maxAlloc: 0.85, fundingBpsDay: 0.8 },

  // EQUITIES / xSTOCKS (4)
  { sym: "NVDA", yahoo: "NVDA", assetClass: "EQUITIES_XSTOCKS", label: "NVDA / NVDAx", feeBps: 3.5, periodsPerYear: 252, targetVol: 0.34, maxAlloc: 0.9, fundingBpsDay: 1.0 },
  { sym: "SPY", yahoo: "SPY", assetClass: "EQUITIES_XSTOCKS", label: "SPY / SPYx", feeBps: 2.5, periodsPerYear: 252, targetVol: 0.18, maxAlloc: 0.95, fundingBpsDay: 0.7 },
  { sym: "TSLA", yahoo: "TSLA", assetClass: "EQUITIES_XSTOCKS", label: "TSLA / TSLAx", feeBps: 3.5, periodsPerYear: 252, targetVol: 0.36, maxAlloc: 0.85, fundingBpsDay: 1.0 },
  { sym: "AAPL", yahoo: "AAPL", assetClass: "EQUITIES_XSTOCKS", label: "AAPL / AAPLx", feeBps: 3.0, periodsPerYear: 252, targetVol: 0.24, maxAlloc: 0.9, fundingBpsDay: 0.8 },

  // CRYPTO MAJORS (5)
  { sym: "BTC", yahoo: "BTC-USD", assetClass: "CRYPTO_MAJORS", label: "BTC/USD", feeBps: 6.0, periodsPerYear: 365, targetVol: 0.42, maxAlloc: 0.9, fundingBpsDay: 2.5 },
  { sym: "ETH", yahoo: "ETH-USD", assetClass: "CRYPTO_MAJORS", label: "ETH/USD", feeBps: 6.0, periodsPerYear: 365, targetVol: 0.48, maxAlloc: 0.85, fundingBpsDay: 2.5 },
  { sym: "SOL", yahoo: "SOL-USD", assetClass: "CRYPTO_MAJORS", label: "SOL/USD", feeBps: 6.0, periodsPerYear: 365, targetVol: 0.55, maxAlloc: 0.85, fundingBpsDay: 3.0 },
  { sym: "XRP", yahoo: "XRP-USD", assetClass: "CRYPTO_MAJORS", label: "XRP/USD", feeBps: 7.0, periodsPerYear: 365, targetVol: 0.48, maxAlloc: 0.8, fundingBpsDay: 3.0 },
  { sym: "BNB", yahoo: "BNB-USD", assetClass: "CRYPTO_MAJORS", label: "BNB/USD", feeBps: 6.5, periodsPerYear: 365, targetVol: 0.44, maxAlloc: 0.85, fundingBpsDay: 2.5 },

  // MEMECOINS / "MICIN" (5) — realistic 22 bps DEX/spot friction & strict volatility caps
  { sym: "DOGE", yahoo: "DOGE-USD", assetClass: "MEMECOIN_MICIN", label: "DOGE/USD", feeBps: 14.0, periodsPerYear: 365, targetVol: 0.5, maxAlloc: 0.65, isMicin: true, fundingBpsDay: 4.0 },
  { sym: "SHIB", yahoo: "SHIB-USD", assetClass: "MEMECOIN_MICIN", label: "SHIB/USD", feeBps: 20.0, periodsPerYear: 365, targetVol: 0.48, maxAlloc: 0.55, isMicin: true, fundingBpsDay: 4.5 },
  { sym: "BONK", yahoo: "BONK-USD", assetClass: "MEMECOIN_MICIN", label: "BONK/USD", feeBps: 22.0, periodsPerYear: 365, targetVol: 0.45, maxAlloc: 0.5, isMicin: true, fundingBpsDay: 5.0 },
  { sym: "PEPE", yahoo: "PEPE24478-USD", assetClass: "MEMECOIN_MICIN", label: "PEPE/USD", feeBps: 22.0, periodsPerYear: 365, targetVol: 0.45, maxAlloc: 0.5, isMicin: true, fundingBpsDay: 5.0 },
  { sym: "WIF", yahoo: "WIF-USD", assetClass: "MEMECOIN_MICIN", label: "WIF/USD", feeBps: 22.0, periodsPerYear: 365, targetVol: 0.45, maxAlloc: 0.5, isMicin: true, fundingBpsDay: 5.0 },
];
