export type StrategyAsset = "SOL-USD" | "BTC-USD" | "ETH-USD";

export interface OhlcvCandle {
  timestampMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OhlcvDataset {
  asset: StrategyAsset;
  dataSource: "kraken-ohlc-1h" | "coinbase-candles-1h";
  intervalMinutes: 60;
  candles: OhlcvCandle[];
  windowStartIso: string;
  windowEndIso: string;
  fetchedAt: string;
}

const ASSET_PAIRS: Record<
  StrategyAsset,
  { krakenPair: string; krakenKeys: string[]; coinbaseProduct: string }
> = {
  "SOL-USD": {
    krakenPair: "SOLUSD",
    krakenKeys: ["SOLUSD"],
    coinbaseProduct: "SOL-USD",
  },
  "BTC-USD": {
    krakenPair: "XBTUSD",
    krakenKeys: ["XXBTZUSD", "XBTUSD"],
    coinbaseProduct: "BTC-USD",
  },
  "ETH-USD": {
    krakenPair: "ETHUSD",
    krakenKeys: ["XETHZUSD", "ETHUSD"],
    coinbaseProduct: "ETH-USD",
  },
};

const CACHE_TTL_MS = 60_000;
const cache = new Map<StrategyAsset, { fetchedAtMs: number; dataset: OhlcvDataset }>();

async function fetchJson<T>(url: string, timeoutMs = 6000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "VetoDesk/1.0",
      },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchHourlyOhlcv(
  asset: StrategyAsset,
  forceRefresh = false
): Promise<OhlcvDataset> {
  const existing = cache.get(asset);
  if (!forceRefresh && existing && Date.now() - existing.fetchedAtMs < CACHE_TTL_MS) {
    return existing.dataset;
  }

  const meta = ASSET_PAIRS[asset];
  // Primary: Kraken Public 1h OHLC (~720 candles / 30 days)
  try {
    const json = await fetchJson<{
      error?: string[];
      result?: Record<string, Array<[number, string, string, string, string, string, string, number]>>;
    }>(`https://api.kraken.com/0/public/OHLC?pair=${meta.krakenPair}&interval=60`);

    const result = json.result ?? {};
    const key = meta.krakenKeys.find((k) => Array.isArray(result[k]));
    if (key) {
      const rows = result[key] ?? [];
      const candles: OhlcvCandle[] = rows
        .map((r) => ({
          timestampMs: Number(r[0]) * 1000,
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          volume: Number(r[6]),
        }))
        .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.timestampMs))
        .sort((a, b) => a.timestampMs - b.timestampMs);

      if (candles.length >= 120) {
        const dataset: OhlcvDataset = {
          asset,
          dataSource: "kraken-ohlc-1h",
          intervalMinutes: 60,
          candles,
          windowStartIso: new Date(candles[0].timestampMs).toISOString(),
          windowEndIso: new Date(candles[candles.length - 1].timestampMs).toISOString(),
          fetchedAt: new Date().toISOString(),
        };
        cache.set(asset, { fetchedAtMs: Date.now(), dataset });
        return dataset;
      }
    }
  } catch {
    // Fall through to Coinbase candles
  }

  // Fallback: Coinbase Exchange 1h candles (~300 candles)
  const cbRows = await fetchJson<Array<[number, number, number, number, number, number]>>(
    `https://api.exchange.coinbase.com/products/${meta.coinbaseProduct}/candles?granularity=3600`
  );
  const candles: OhlcvCandle[] = cbRows
    .map((r) => ({
      timestampMs: Number(r[0]) * 1000,
      low: Number(r[1]),
      high: Number(r[2]),
      open: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[5]),
    }))
    .filter((c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.timestampMs))
    .sort((a, b) => a.timestampMs - b.timestampMs);

  if (candles.length < 60) {
    throw new Error(`Insufficient historical OHLCV bars for ${asset} (${candles.length}).`);
  }

  const dataset: OhlcvDataset = {
    asset,
    dataSource: "coinbase-candles-1h",
    intervalMinutes: 60,
    candles,
    windowStartIso: new Date(candles[0].timestampMs).toISOString(),
    windowEndIso: new Date(candles[candles.length - 1].timestampMs).toISOString(),
    fetchedAt: new Date().toISOString(),
  };
  cache.set(asset, { fetchedAtMs: Date.now(), dataset });
  return dataset;
}
