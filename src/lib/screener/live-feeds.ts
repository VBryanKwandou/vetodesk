// 100% browser-direct CORS live feed fetcher.
// Zero Cloudflare Worker invocations and zero Vercel CPU per screening tick.

export interface LiveFeedQuote {
  sym: string;
  price: number;
  source: string;
}

export interface LiveMeteoraPool {
  address: string;
  pair: string;
  price: number;
  tvlUsd: number;
  volume24hUsd: number;
  aprPct: number;
  feeBps: number;
}

export interface LiveScreenerTick {
  fetchedAt: string;
  elapsedMs: number;
  quotesBySym: Record<string, LiveFeedQuote>;
  solPricesByVenue: Array<{ venue: string; price: number }>;
  liveArbSpreadBps: number;
  liveArbPair: string | null;
  meteoraPool: LiveMeteoraPool | null;
  activeSources: string[];
  cfCallsUsed: 0;
  vercelCpuUsed: 0;
}

async function fetchJson(url: string, init?: RequestInit, timeoutMs = 6000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchDirectLiveScreenerTick(): Promise<LiveScreenerTick> {
  const t0 = Date.now();
  const quotesBySym: Record<string, LiveFeedQuote> = {};
  const solPricesByVenue: Array<{ venue: string; price: number }> = [];
  const activeSources: string[] = [];
  let meteoraPool: LiveMeteoraPool | null = null;

  await Promise.allSettled([
    // 1. Hyperliquid allMids (single POST covers Crypto Majors + Micin)
    (async () => {
      const mids = (await fetchJson("https://api.hyperliquid.xyz/info", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "allMids" }),
      })) as Record<string, string>;
      if (!mids || typeof mids !== "object") return;
      const directMap: Array<[string, string, number]> = [
        ["BTC", "BTC", 1],
        ["ETH", "ETH", 1],
        ["SOL", "SOL", 1],
        ["XRP", "XRP", 1],
        ["BNB", "BNB", 1],
        ["DOGE", "DOGE", 1],
        ["SHIB", "kSHIB", 1000],
        ["PEPE", "kPEPE", 1000],
        ["BONK", "kBONK", 1000],
        ["WIF", "WIF", 1],
      ];
      let got = 0;
      for (const [sym, hlKey, divisor] of directMap) {
        const raw = Number(mids[hlKey]);
        if (Number.isFinite(raw) && raw > 0) {
          quotesBySym[sym] = { sym, price: raw / divisor, source: "hyperliquid" };
          got++;
        }
      }
      const solRaw = Number(mids.SOL);
      if (Number.isFinite(solRaw) && solRaw > 0) {
        solPricesByVenue.push({ venue: "Hyperliquid", price: solRaw });
      }
      if (got > 0) activeSources.push("Hyperliquid");
    })(),

    // 2. Kraken Spot Ticker (Stablecoin pegs + SOL/BTC/ETH reference)
    (async () => {
      const json = (await fetchJson(
        "https://api.kraken.com/0/public/Ticker?pair=USDCUSD,USDTUSD,DAIUSD,XBTUSD,ETHUSD,SOLUSD"
      )) as { result?: Record<string, { c?: string[] }> };
      const res = json?.result || {};
      const map: Array<[string[], string]> = [
        [["USDCUSD"], "USDC"],
        [["USDTZUSD", "USDTUSD"], "USDT"],
        [["DAIUSD"], "DAI"],
        [["XXBTZUSD", "XBTUSD"], "BTC"],
        [["XETHZUSD", "ETHUSD"], "ETH"],
        [["SOLUSD"], "SOL"],
      ];
      let got = 0;
      for (const [keys, sym] of map) {
        const found = keys.map((k) => res[k]).find(Boolean);
        const px = Number(found?.c?.[0]);
        if (Number.isFinite(px) && px > 0) {
          if (!quotesBySym[sym] || sym === "USDC" || sym === "USDT" || sym === "DAI") {
            quotesBySym[sym] = { sym, price: px, source: "kraken" };
          }
          if (sym === "SOL") solPricesByVenue.push({ venue: "Kraken", price: px });
          got++;
        }
      }
      if (got > 0) activeSources.push("Kraken");
    })(),

    // 3. Frankfurter ECB Forex rates
    (async () => {
      const json = (await fetchJson(
        "https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,JPY,AUD,CHF"
      )) as { rates?: Record<string, number> };
      const r = json?.rates || {};
      if (r.EUR > 0) quotesBySym.EURUSD = { sym: "EURUSD", price: 1 / r.EUR, source: "ecb" };
      if (r.GBP > 0) quotesBySym.GBPUSD = { sym: "GBPUSD", price: 1 / r.GBP, source: "ecb" };
      if (r.JPY > 0) quotesBySym.USDJPY = { sym: "USDJPY", price: r.JPY, source: "ecb" };
      if (r.AUD > 0) quotesBySym.AUDUSD = { sym: "AUDUSD", price: 1 / r.AUD, source: "ecb" };
      if (r.CHF > 0) quotesBySym.USDCHF = { sym: "USDCHF", price: r.CHF, source: "ecb" };
      if (r.JPY > 0 && r.EUR > 0) {
        quotesBySym.EURJPY = { sym: "EURJPY", price: r.JPY / r.EUR, source: "ecb" };
      }
      if (Object.keys(r).length > 0) activeSources.push("ECB FX");
    })(),

    // 4. Jupiter v1 Quotes (SOL->USDC + SOL->NVDAx xStocks)
    (async () => {
      const solJson = (await fetchJson(
        "https://lite-api.jup.ag/swap/v1/quote?inputMint=So11111111111111111111111111111111111111112&outputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=1000000000&slippageBps=50"
      )) as { outAmount?: string };
      const solPx = Number(solJson?.outAmount || 0) / 1e6;
      if (Number.isFinite(solPx) && solPx > 0) {
        solPricesByVenue.push({ venue: "Jupiter", price: solPx });
        if (!quotesBySym.SOL) quotesBySym.SOL = { sym: "SOL", price: solPx, source: "jupiter" };
        activeSources.push("Jupiter");
        try {
          const nvdaxJson = (await fetchJson(
            "https://lite-api.jup.ag/swap/v1/quote?inputMint=So11111111111111111111111111111111111111112&outputMint=Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh&amount=1000000000&slippageBps=50"
          )) as { outAmount?: string };
          const nvdaxOut = Number(nvdaxJson?.outAmount || 0) / 1e8;
          if (nvdaxOut > 0) {
            quotesBySym.NVDA = { sym: "NVDA", price: solPx / nvdaxOut, source: "jupiter-xstocks" };
          }
        } catch {
          // optional xStocks quote stays non-blocking
        }
      }
    })(),

    // 5. Meteora DLMM SOL-USDC live pool telemetry
    (async () => {
      const json = (await fetchJson(
        "https://dlmm.datapi.meteora.ag/pools?page=1&page_size=1&query=SOL-USDC"
      )) as { data?: Array<Record<string, unknown>> };
      const p = json?.data?.[0];
      if (!p) return;
      const vol = (p.volume || {}) as Record<string, unknown>;
      const cfg = (p.pool_config || {}) as Record<string, unknown>;
      const px = Number(p.current_price || 0);
      meteoraPool = {
        address: String(p.address || ""),
        pair: String(p.name || "SOL-USDC"),
        price: px,
        tvlUsd: Number(p.tvl || 0),
        volume24hUsd: Number(vol["24h"] || 0),
        aprPct: Number(p.apr || 0) * 100,
        feeBps: Number(cfg.base_fee_pct || 0) * 100,
      };
      if (px > 0) solPricesByVenue.push({ venue: "Meteora DLMM", price: px });
      activeSources.push("Meteora DLMM");
    })(),
  ]);

  let liveArbSpreadBps = 0;
  let liveArbPair: string | null = null;
  if (solPricesByVenue.length >= 2) {
    const sorted = solPricesByVenue.slice().sort((a, b) => a.price - b.price);
    const low = sorted[0];
    const high = sorted[sorted.length - 1];
    liveArbSpreadBps = Number((((high.price - low.price) / low.price) * 10_000).toFixed(2));
    liveArbPair = `${low.venue} -> ${high.venue}`;
  }

  return {
    fetchedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    quotesBySym,
    solPricesByVenue,
    liveArbSpreadBps,
    liveArbPair,
    meteoraPool,
    activeSources,
    cfCallsUsed: 0,
    vercelCpuUsed: 0,
  };
}
