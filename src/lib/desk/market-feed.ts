import { MarketSnapshot, VenueQuote } from "./types";

interface AssetMeta {
  asset: string;
  coinbasePair: string;
  krakenQueryPair: string;
  krakenResultKeys: string[];
  coingeckoId: string;
  binanceSymbol: string;
}

const ASSET_UNIVERSE: Record<string, AssetMeta> = {
  "BTC-USD": {
    asset: "BTC-USD",
    coinbasePair: "BTC-USD",
    krakenQueryPair: "XBTUSD",
    krakenResultKeys: ["XXBTZUSD", "XBTUSD"],
    coingeckoId: "bitcoin",
    binanceSymbol: "BTCUSDT",
  },
  "ETH-USD": {
    asset: "ETH-USD",
    coinbasePair: "ETH-USD",
    krakenQueryPair: "ETHUSD",
    krakenResultKeys: ["XETHZUSD", "ETHUSD"],
    coingeckoId: "ethereum",
    binanceSymbol: "ETHUSDT",
  },
  "SOL-USD": {
    asset: "SOL-USD",
    coinbasePair: "SOL-USD",
    krakenQueryPair: "SOLUSD",
    krakenResultKeys: ["SOLUSD"],
    coingeckoId: "solana",
    binanceSymbol: "SOLUSDT",
  },
  "AVAX-USD": {
    asset: "AVAX-USD",
    coinbasePair: "AVAX-USD",
    krakenQueryPair: "AVAXUSD",
    krakenResultKeys: ["AVAXUSD"],
    coingeckoId: "avalanche-2",
    binanceSymbol: "AVAXUSDT",
  },
  "LINK-USD": {
    asset: "LINK-USD",
    coinbasePair: "LINK-USD",
    krakenQueryPair: "LINKUSD",
    krakenResultKeys: ["LINKUSD"],
    coingeckoId: "chainlink",
    binanceSymbol: "LINKUSDT",
  },
  "SUI-USD": {
    asset: "SUI-USD",
    coinbasePair: "SUI-USD",
    krakenQueryPair: "SUIUSD",
    krakenResultKeys: ["SUIUSD"],
    coingeckoId: "sui",
    binanceSymbol: "SUIUSDT",
  },
};

const CACHE_TTL_MS = 15_000;
let cachedResult: { fetchedAtMs: number; snapshots: MarketSnapshot[] } | null = null;

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4500): Promise<T> {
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
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

interface CoinbaseTickerRes {
  bid?: string;
  ask?: string;
  price?: string;
  volume?: string;
}

interface CoinbaseStatsRes {
  open?: string;
  last?: string;
  volume?: string;
}

async function fetchCoinbaseQuotes(assets: AssetMeta[]): Promise<Map<string, VenueQuote>> {
  const map = new Map<string, VenueQuote>();
  await Promise.all(
    assets.map(async (meta) => {
      const t0 = Date.now();
      try {
        const [ticker, stats] = await Promise.all([
          fetchJsonWithTimeout<CoinbaseTickerRes>(
            `https://api.exchange.coinbase.com/products/${meta.coinbasePair}/ticker`
          ),
          fetchJsonWithTimeout<CoinbaseStatsRes>(
            `https://api.exchange.coinbase.com/products/${meta.coinbasePair}/stats`
          ),
        ]);
        const bid = Number(ticker.bid);
        const ask = Number(ticker.ask);
        const last = Number(ticker.price);
        const open = Number(stats.open);
        const baseVol = Number(ticker.volume || stats.volume || 0);
        if (!Number.isFinite(bid) || !Number.isFinite(ask) || !Number.isFinite(last) || last <= 0) {
          return;
        }
        const mid = (bid + ask) / 2;
        const spreadBps = mid > 0 ? ((ask - bid) / mid) * 10000 : 0;
        const change24hPct = open > 0 ? ((last - open) / open) * 100 : 0;
        map.set(meta.asset, {
          venue: "coinbase",
          symbol: meta.coinbasePair,
          bid,
          ask,
          last,
          spreadBps: Number(spreadBps.toFixed(2)),
          volume24hUsd: Number((baseVol * last).toFixed(0)),
          change24hPct: Number(change24hPct.toFixed(2)),
          fetchedAt: new Date().toISOString(),
          latencyMs: Date.now() - t0,
        });
      } catch {
        // Venue unavailable; excluded without fabricating prices
      }
    })
  );
  return map;
}

interface KrakenTickerPayload {
  error?: string[];
  result?: Record<
    string,
    {
      a?: [string, string, string];
      b?: [string, string, string];
      c?: [string, string];
      v?: [string, string];
      o?: string;
    }
  >;
}

async function fetchKrakenQuotes(assets: AssetMeta[]): Promise<Map<string, VenueQuote>> {
  const map = new Map<string, VenueQuote>();
  const t0 = Date.now();
  try {
    const pairs = assets.map((a) => a.krakenQueryPair).join(",");
    const data = await fetchJsonWithTimeout<KrakenTickerPayload>(
      `https://api.kraken.com/0/public/Ticker?pair=${encodeURIComponent(pairs)}`
    );
    const result = data.result ?? {};
    for (const meta of assets) {
      const key = meta.krakenResultKeys.find((k) => Boolean(result[k]));
      if (!key) continue;
      const entry = result[key];
      const ask = Number(entry.a?.[0]);
      const bid = Number(entry.b?.[0]);
      const last = Number(entry.c?.[0]);
      const baseVol24h = Number(entry.v?.[1] ?? 0);
      const open = Number(entry.o ?? 0);
      if (!Number.isFinite(bid) || !Number.isFinite(ask) || !Number.isFinite(last) || last <= 0) {
        continue;
      }
      const mid = (bid + ask) / 2;
      const spreadBps = mid > 0 ? ((ask - bid) / mid) * 10000 : 0;
      const change24hPct = open > 0 ? ((last - open) / open) * 100 : 0;
      map.set(meta.asset, {
        venue: "kraken",
        symbol: key,
        bid,
        ask,
        last,
        spreadBps: Number(spreadBps.toFixed(2)),
        volume24hUsd: Number((baseVol24h * last).toFixed(0)),
        change24hPct: Number(change24hPct.toFixed(2)),
        fetchedAt: new Date().toISOString(),
        latencyMs: Date.now() - t0,
      });
    }
  } catch {
    // Kraken unavailable
  }
  return map;
}

type CoinGeckoSimpleRes = Record<
  string,
  {
    usd?: number;
    usd_24h_vol?: number;
    usd_24h_change?: number;
  }
>;

async function fetchCoinGeckoQuotes(assets: AssetMeta[]): Promise<Map<string, VenueQuote>> {
  const map = new Map<string, VenueQuote>();
  const t0 = Date.now();
  try {
    const ids = assets.map((a) => a.coingeckoId).join(",");
    const data = await fetchJsonWithTimeout<CoinGeckoSimpleRes>(
      `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd&include_24hr_vol=true&include_24hr_change=true`
    );
    for (const meta of assets) {
      const row = data[meta.coingeckoId];
      if (!row || !Number.isFinite(row.usd) || (row.usd ?? 0) <= 0) continue;
      const price = Number(row.usd);
      map.set(meta.asset, {
        venue: "coingecko",
        symbol: meta.coingeckoId,
        bid: price,
        ask: price,
        last: price,
        spreadBps: 0,
        volume24hUsd: Number((row.usd_24h_vol ?? 0).toFixed(0)),
        change24hPct: Number((row.usd_24h_change ?? 0).toFixed(2)),
        fetchedAt: new Date().toISOString(),
        latencyMs: Date.now() - t0,
      });
    }
  } catch {
    // CoinGecko rate limit or network error; tolerated gracefully
  }
  return map;
}

async function fetchDefiLlamaQuotes(assets: AssetMeta[]): Promise<Map<string, VenueQuote>> {
  const map = new Map<string, VenueQuote>();
  const t0 = Date.now();
  try {
    const coins = assets.map((a) => `coingecko:${a.coingeckoId}`).join(",");
    const data = await fetchJsonWithTimeout<{
      coins?: Record<string, { price?: number; timestamp?: number; confidence?: number }>;
    }>(`https://coins.llama.fi/prices/current/${encodeURIComponent(coins)}`);
    const coinMap = data.coins ?? {};
    for (const meta of assets) {
      const row = coinMap[`coingecko:${meta.coingeckoId}`];
      if (!row || !Number.isFinite(row.price) || (row.price ?? 0) <= 0) continue;
      const price = Number(row.price);
      map.set(meta.asset, {
        venue: "defillama",
        symbol: `coingecko:${meta.coingeckoId}`,
        bid: price,
        ask: price,
        last: price,
        spreadBps: 0,
        volume24hUsd: 0,
        change24hPct: 0,
        fetchedAt: new Date().toISOString(),
        latencyMs: Date.now() - t0,
      });
    }
  } catch {
    // DeFiLlama unavailable; tolerated gracefully
  }
  return map;
}

interface Binance24hItem {
  symbol: string;
  bidPrice: string;
  askPrice: string;
  lastPrice: string;
  quoteVolume: string;
  priceChangePercent: string;
}

async function fetchBinanceQuotes(assets: AssetMeta[]): Promise<Map<string, VenueQuote>> {
  const map = new Map<string, VenueQuote>();
  const t0 = Date.now();
  try {
    const symbols = JSON.stringify(assets.map((a) => a.binanceSymbol));
    const rows = await fetchJsonWithTimeout<Binance24hItem[]>(
      `https://api.binance.com/api/v3/ticker/24hr?symbols=${encodeURIComponent(symbols)}`,
      3000
    );
    for (const meta of assets) {
      const row = rows.find((r) => r.symbol === meta.binanceSymbol);
      if (!row) continue;
      const bid = Number(row.bidPrice);
      const ask = Number(row.askPrice);
      const last = Number(row.lastPrice);
      if (!Number.isFinite(last) || last <= 0) continue;
      const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : last;
      const spreadBps = bid > 0 && ask > 0 && mid > 0 ? ((ask - bid) / mid) * 10000 : 0;
      map.set(meta.asset, {
        venue: "binance",
        symbol: meta.binanceSymbol,
        bid: bid || last,
        ask: ask || last,
        last,
        spreadBps: Number(spreadBps.toFixed(2)),
        volume24hUsd: Number(Number(row.quoteVolume || 0).toFixed(0)),
        change24hPct: Number(Number(row.priceChangePercent || 0).toFixed(2)),
        fetchedAt: new Date().toISOString(),
        latencyMs: Date.now() - t0,
      });
    }
  } catch {
    // Binance returns 451 in some US cloud regions; safely ignored as supplementary
  }
  return map;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

export async function fetchLiveMarketSnapshots(
  allowedAssets: string[],
  forceRefresh = false
): Promise<MarketSnapshot[]> {
  if (!forceRefresh && cachedResult && Date.now() - cachedResult.fetchedAtMs < CACHE_TTL_MS) {
    return cachedResult.snapshots.filter((s) => allowedAssets.includes(s.asset));
  }

  const metas = allowedAssets
    .map((asset) => ASSET_UNIVERSE[asset])
    .filter((m): m is AssetMeta => Boolean(m));

  const [coinbase, kraken, coingecko, defillama, binance] = await Promise.all([
    fetchCoinbaseQuotes(metas),
    fetchKrakenQuotes(metas),
    fetchCoinGeckoQuotes(metas),
    fetchDefiLlamaQuotes(metas),
    fetchBinanceQuotes(metas),
  ]);

  const nowIso = new Date().toISOString();
  const snapshots: MarketSnapshot[] = metas.map((meta) => {
    const venues: VenueQuote[] = [];
    for (const source of [coinbase, kraken, defillama, binance, coingecko]) {
      const q = source.get(meta.asset);
      if (q) venues.push(q);
    }

    const orderbookVenues = venues.filter((v) => v.venue !== "coingecko" && v.venue !== "defillama");
    const priceList = venues.map((v) => v.last).filter((p) => p > 0);
    const medianPrice = median(priceList);

    const bestBid =
      orderbookVenues.length > 0
        ? Math.max(...orderbookVenues.map((v) => v.bid))
        : medianPrice;
    const bestAsk =
      orderbookVenues.length > 0
        ? Math.min(...orderbookVenues.map((v) => v.ask))
        : medianPrice;

    const spreads = orderbookVenues.map((v) => v.spreadBps).filter((s) => s >= 0);
    const compositeSpreadBps = spreads.length > 0 ? Math.min(...spreads) : 0;

    const maxP = priceList.length > 0 ? Math.max(...priceList) : 0;
    const minP = priceList.length > 0 ? Math.min(...priceList) : 0;
    const crossVenueBasisBps =
      medianPrice > 0 && priceList.length >= 2
        ? Number((((maxP - minP) / medianPrice) * 10000).toFixed(2))
        : 0;

    const cg = coingecko.get(meta.asset);
    const exchangeVolSum = orderbookVenues.reduce((acc, v) => acc + v.volume24hUsd, 0);
    const aggregateVolume24hUsd = cg && cg.volume24hUsd > exchangeVolSum ? cg.volume24hUsd : exchangeVolSum;

    const changes = venues.map((v) => v.change24hPct).filter((c) => Number.isFinite(c) && c !== 0);
    const change24hPct = changes.length > 0 ? Number(median(changes).toFixed(2)) : 0;

    const feedStatus =
      venues.length >= 2
        ? "LIVE_MULTI_VENUE"
        : venues.length === 1
        ? "DEGRADED_SINGLE_VENUE"
        : "STALE_OR_OFFLINE";

    return {
      asset: meta.asset,
      fetchedAt: nowIso,
      quoteAgeSeconds: 0,
      venues,
      liveVenueCount: venues.length,
      medianPrice: Number(medianPrice.toFixed(6)),
      bestBid: Number(bestBid.toFixed(6)),
      bestAsk: Number(bestAsk.toFixed(6)),
      compositeSpreadBps: Number(compositeSpreadBps.toFixed(2)),
      crossVenueBasisBps,
      aggregateVolume24hUsd: Number(aggregateVolume24hUsd.toFixed(0)),
      change24hPct,
      feedStatus,
    };
  });

  cachedResult = { fetchedAtMs: Date.now(), snapshots };
  return snapshots;
}
