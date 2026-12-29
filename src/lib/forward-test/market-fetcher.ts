import type {
  ForwardCandle,
  ForwardMarketBundle,
  ForwardMarketQuote,
  ForwardMeteoraPool,
  ForwardSolVenuePrice,
} from "./types";

const TIMEOUT_MS = 6500;
const CORE_SPOT_SYMS = ["BTC", "ETH", "SOL", "DOGE"] as const;

function roundN(v: number, digits = 6): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

async function fetchJsonTimed(
  url: string,
  init?: RequestInit,
  timeoutMs = TIMEOUT_MS
): Promise<{ data: unknown; latencyMs: number }> {
  const t0 = Date.now();
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return { data, latencyMs: Date.now() - t0 };
}

function parseOkxCandles(rawRows: unknown): ForwardCandle[] {
  if (!Array.isArray(rawRows)) return [];
  const parsed: ForwardCandle[] = [];
  for (const row of rawRows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const tsMs = Number(row[0]);
    const o = Number(row[1]);
    const h = Number(row[2]);
    const l = Number(row[3]);
    const c = Number(row[4]);
    const v = Number(row[5]);
    if (tsMs > 0 && o > 0 && h >= l && c > 0) {
      parsed.push({ tsMs, o, h, l, c, v: Number.isFinite(v) ? v : 0 });
    }
  }
  parsed.sort((a, b) => a.tsMs - b.tsMs);
  return parsed;
}

function parseCoinbaseCandles(rawRows: unknown): ForwardCandle[] {
  if (!Array.isArray(rawRows)) return [];
  const parsed: ForwardCandle[] = [];
  for (const row of rawRows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const tsMs = Number(row[0]) * 1000;
    const l = Number(row[1]);
    const h = Number(row[2]);
    const o = Number(row[3]);
    const c = Number(row[4]);
    const v = Number(row[5]);
    if (tsMs > 0 && o > 0 && h >= l && c > 0) {
      parsed.push({ tsMs, o, h, l, c, v: Number.isFinite(v) ? v : 0 });
    }
  }
  parsed.sort((a, b) => a.tsMs - b.tsMs);
  return parsed.slice(-65);
}

/**
 * Multi-venue live market bundle fetcher.
 * Works identically in Node.js (tsx) and Cloudflare Workers with zero node:* imports.
 * Never depends solely on geo-restricted Binance endpoints.
 */
export async function fetchForwardMarketBundle(): Promise<ForwardMarketBundle> {
  const t0 = Date.now();
  const quotes: Record<string, ForwardMarketQuote> = {};
  const candles1h: Record<string, ForwardCandle[]> = {};
  const candles4h: Record<string, ForwardCandle[]> = {};
  const solPricesByVenue: ForwardSolVenuePrice[] = [];
  const activeSourceSet = new Set<string>();
  let meteoraPool: ForwardMeteoraPool | null = null;

  await Promise.allSettled([
    // 1. OKX Spot Tickers + 1H/4H Candles (BTC, ETH, SOL, DOGE)
    ...CORE_SPOT_SYMS.map(async (sym) => {
      const instId = `${sym}-USDT`;
      const [tk, c1, c4] = await Promise.allSettled([
        fetchJsonTimed(`https://www.okx.com/api/v5/market/ticker?instId=${instId}`),
        fetchJsonTimed(`https://www.okx.com/api/v5/market/candles?instId=${instId}&bar=1H&limit=65`),
        fetchJsonTimed(`https://www.okx.com/api/v5/market/candles?instId=${instId}&bar=4H&limit=65`),
      ]);

      if (tk.status === "fulfilled") {
        const rows = (tk.value.data as { data?: Array<Record<string, string>> })?.data;
        const row = rows?.[0];
        if (row) {
          const bid = Number(row.bidPx || 0);
          const ask = Number(row.askPx || 0);
          const last = Number(row.last || 0);
          const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : last;
          if (mid > 0) {
            const effBid = bid > 0 ? bid : mid * 0.9998;
            const effAsk = ask > 0 ? ask : mid * 1.0002;
            const spreadBps = roundN(((effAsk - effBid) / mid) * 10_000, 2);
            quotes[sym] = {
              sym,
              price: roundN(mid, sym === "DOGE" ? 6 : 4),
              bid: roundN(effBid, sym === "DOGE" ? 6 : 4),
              ask: roundN(effAsk, sym === "DOGE" ? 6 : 4),
              spreadBps: Math.max(0.2, spreadBps),
              venue: "okx",
              latencyMs: tk.value.latencyMs,
            };
            activeSourceSet.add("OKX");
            if (sym === "SOL") {
              solPricesByVenue.push({ venue: "OKX", price: roundN(mid, 4) });
            }
          }
        }
      }

      if (c1.status === "fulfilled") {
        const parsed = parseOkxCandles((c1.value.data as { data?: unknown })?.data);
        if (parsed.length >= 25) candles1h[sym] = parsed;
      }
      if (c4.status === "fulfilled") {
        const parsed = parseOkxCandles((c4.value.data as { data?: unknown })?.data);
        if (parsed.length >= 25) candles4h[sym] = parsed;
      }
    }),

    // 2. Kraken Public Ticker (USDC peg + backup BTC/ETH/SOL quotes)
    (async () => {
      const { data, latencyMs } = await fetchJsonTimed(
        "https://api.kraken.com/0/public/Ticker?pair=USDCUSD,USDTUSD,XBTUSD,ETHUSD,SOLUSD"
      );
      const res = (data as { result?: Record<string, { b?: string[]; a?: string[]; c?: string[] }> })?.result || {};
      const map: Array<[string[], string, number]> = [
        [["USDCUSD"], "USDC", 5],
        [["USDTZUSD", "USDTUSD"], "USDT", 5],
        [["XXBTZUSD", "XBTUSD"], "BTC", 2],
        [["XETHZUSD", "ETHUSD"], "ETH", 3],
        [["SOLUSD"], "SOL", 4],
      ];
      let ok = 0;
      for (const [keys, sym, dec] of map) {
        const row = keys.map((k) => res[k]).find(Boolean);
        if (!row) continue;
        const bid = Number(row.b?.[0] || 0);
        const ask = Number(row.a?.[0] || 0);
        const last = Number(row.c?.[0] || 0);
        const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : last;
        if (!(mid > 0)) continue;
        const effBid = bid > 0 ? bid : mid * 0.9999;
        const effAsk = ask > 0 ? ask : mid * 1.0001;
        const spreadBps = Math.max(0.2, roundN(((effAsk - effBid) / mid) * 10_000, 2));
        if (!quotes[sym] || sym === "USDC" || sym === "USDT") {
          quotes[sym] = {
            sym,
            price: roundN(mid, dec),
            bid: roundN(effBid, dec),
            ask: roundN(effAsk, dec),
            spreadBps,
            venue: "kraken",
            latencyMs,
          };
        }
        if (sym === "SOL") {
          solPricesByVenue.push({ venue: "Kraken", price: roundN(mid, 4) });
        }
        ok++;
      }
      if (ok > 0) activeSourceSet.add("Kraken");
    })(),

    // 3. Hyperliquid allMids (backup quotes + SOL cross-venue price)
    (async () => {
      const { data, latencyMs } = await fetchJsonTimed("https://api.hyperliquid.xyz/info", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "allMids" }),
      });
      const mids = data as Record<string, string>;
      if (!mids || typeof mids !== "object") return;
      let ok = 0;
      for (const sym of CORE_SPOT_SYMS) {
        const px = Number(mids[sym]);
        if (!Number.isFinite(px) || px <= 0) continue;
        if (!quotes[sym]) {
          const halfSpread = sym === "DOGE" ? 0.0005 : 0.0002;
          quotes[sym] = {
            sym,
            price: roundN(px, sym === "DOGE" ? 6 : 4),
            bid: roundN(px * (1 - halfSpread), sym === "DOGE" ? 6 : 4),
            ask: roundN(px * (1 + halfSpread), sym === "DOGE" ? 6 : 4),
            spreadBps: roundN(halfSpread * 2 * 10_000, 2),
            venue: "hyperliquid",
            latencyMs,
          };
        }
        if (sym === "SOL") {
          solPricesByVenue.push({ venue: "Hyperliquid", price: roundN(px, 4) });
        }
        ok++;
      }
      if (ok > 0) activeSourceSet.add("Hyperliquid");
    })(),

    // 4. Jupiter v1 Quote (SOL -> USDC)
    (async () => {
      const { data, latencyMs } = await fetchJsonTimed(
        "https://lite-api.jup.ag/swap/v1/quote?inputMint=So11111111111111111111111111111111111111112&outputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=1000000000&slippageBps=50"
      );
      const q = data as { outAmount?: string; priceImpactPct?: string };
      const solPx = Number(q?.outAmount || 0) / 1e6;
      if (Number.isFinite(solPx) && solPx > 0) {
        solPricesByVenue.push({ venue: "Jupiter", price: roundN(solPx, 4) });
        if (!quotes.SOL) {
          const impBps = Math.max(1, roundN(Number(q?.priceImpactPct || 0) * 10_000, 2));
          quotes.SOL = {
            sym: "SOL",
            price: roundN(solPx, 4),
            bid: roundN(solPx * (1 - impBps / 20_000), 4),
            ask: roundN(solPx * (1 + impBps / 20_000), 4),
            spreadBps: impBps,
            venue: "jupiter",
            latencyMs,
          };
        }
        activeSourceSet.add("Jupiter");
      }
    })(),

    // 5. Meteora DLMM SOL-USDC live pool telemetry
    (async () => {
      const { data } = await fetchJsonTimed(
        "https://dlmm.datapi.meteora.ag/pools?page=1&page_size=1&query=SOL-USDC"
      );
      const list = (data as { data?: Array<Record<string, unknown>> })?.data;
      const p = list?.[0];
      if (!p) return;
      const vol = (p.volume || {}) as Record<string, unknown>;
      const cfg = (p.pool_config || {}) as Record<string, unknown>;
      const price = roundN(Number(p.current_price || 0), 4);
      meteoraPool = {
        address: String(p.address || ""),
        pair: String(p.name || "SOL-USDC"),
        price,
        tvlUsd: roundN(Number(p.tvl || 0), 2),
        volume24hUsd: roundN(Number(vol["24h"] || 0), 2),
        aprPct: roundN(Number(p.apr || 0) * 100, 2),
        feeBps: roundN(Number(cfg.base_fee_pct || 0) * 100, 2),
      };
      if (price > 0) {
        solPricesByVenue.push({ venue: "Meteora DLMM", price });
      }
      activeSourceSet.add("Meteora DLMM");
    })(),
  ]);

  // 6. Coinbase Exchange candle fallback for any missing 1h / 4h series
  const missingCandles: Array<{ sym: string; tf: "1h" | "4h"; gran: number }> = [];
  for (const sym of CORE_SPOT_SYMS) {
    if (!candles1h[sym] || candles1h[sym].length < 25) {
      missingCandles.push({ sym, tf: "1h", gran: 3600 });
    }
    if (!candles4h[sym] || candles4h[sym].length < 25) {
      missingCandles.push({ sym, tf: "4h", gran: 14400 });
    }
  }

  if (missingCandles.length > 0) {
    await Promise.allSettled(
      missingCandles.map(async ({ sym, tf, gran }) => {
        const { data } = await fetchJsonTimed(
          `https://api.exchange.coinbase.com/products/${sym}-USD/candles?granularity=${gran}`,
          { headers: { "User-Agent": "VetoDeskForwardTest/1.0" } }
        );
        const parsed = parseCoinbaseCandles(data);
        if (parsed.length >= 25) {
          if (tf === "1h") candles1h[sym] = parsed;
          else candles4h[sym] = parsed;
          activeSourceSet.add("Coinbase");
        }
      })
    );
  }

  // Deduplicate venue names for clean arb comparison
  const seenVenues = new Set<string>();
  const uniqueSolPrices: ForwardSolVenuePrice[] = [];
  for (const item of solPricesByVenue) {
    if (!(item.price > 20) || seenVenues.has(item.venue)) continue;
    seenVenues.add(item.venue);
    uniqueSolPrices.push(item);
  }

  let rawSolArbBps = 0;
  let arbBuyVenue: string | null = null;
  let arbSellVenue: string | null = null;
  if (uniqueSolPrices.length >= 2) {
    const sorted = uniqueSolPrices.slice().sort((a, b) => a.price - b.price);
    const low = sorted[0];
    const high = sorted[sorted.length - 1];
    rawSolArbBps = roundN(((high.price - low.price) / low.price) * 10_000, 2);
    arbBuyVenue = low.venue;
    arbSellVenue = high.venue;
  }

  return {
    fetchedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    quotes,
    candles1h,
    candles4h,
    solPricesByVenue: uniqueSolPrices,
    rawSolArbBps,
    arbBuyVenue,
    arbSellVenue,
    meteoraPool,
    activeSources: Array.from(activeSourceSet),
  };
}
