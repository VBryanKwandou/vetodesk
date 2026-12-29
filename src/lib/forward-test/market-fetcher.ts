import type {
  ForwardCandle,
  ForwardFetchMode,
  ForwardMarketBundle,
  ForwardMarketQuote,
  ForwardMeteoraPool,
  ForwardSolVenuePrice,
} from "./types";

const FAST_TIMEOUT_MS = 4500;
const DEEP_TIMEOUT_MS = 6500;
const CORE_SPOT_SYMS = ["BTC", "ETH", "SOL", "DOGE"] as const;

function roundN(v: number, digits = 6): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

async function fetchJsonTimed(
  url: string,
  init?: RequestInit,
  timeoutMs = DEEP_TIMEOUT_MS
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

function pushVenueQuote(
  map: Record<string, ForwardSolVenuePrice[]>,
  sym: string,
  venue: string,
  price: number
) {
  if (!(price > 0) || !Number.isFinite(price)) return;
  if (!map[sym]) map[sym] = [];
  if (map[sym].some((x) => x.venue === venue)) return;
  map[sym].push({ venue, price });
}

/**
 * Two-tier multi-venue live market bundle fetcher (Node.js + Cloudflare Workers compatible):
 * - FAST_O1: 4 ultra-lightweight parallel quote endpoints (Hyperliquid, Kraken, Jupiter, Meteora DLMM).
 *            Zero candle downloads -> minimal subrequests and < 1 ms CPU on Cloudflare Edge.
 * - DEEP_SYNC: Fast endpoints plus OKX spot tickers and 1H/4H candles (with Coinbase fallback).
 */
export async function fetchForwardMarketBundle(options?: {
  mode?: ForwardFetchMode;
}): Promise<ForwardMarketBundle> {
  const mode: ForwardFetchMode = options?.mode ?? "DEEP_SYNC";
  const timeoutMs = mode === "FAST_O1" ? FAST_TIMEOUT_MS : DEEP_TIMEOUT_MS;
  const t0 = Date.now();
  const quotes: Record<string, ForwardMarketQuote> = {};
  const venueQuotesBySym: Record<string, ForwardSolVenuePrice[]> = {};
  const candles1h: Record<string, ForwardCandle[]> = {};
  const candles4h: Record<string, ForwardCandle[]> = {};
  const solPricesByVenue: ForwardSolVenuePrice[] = [];
  const activeSourceSet = new Set<string>();
  let meteoraPool: ForwardMeteoraPool | null = null;

  const fastTasks: Promise<void>[] = [
    // 1. Kraken Public Ticker (USDC peg + BTC/ETH/SOL real bid/ask)
    (async () => {
      const { data, latencyMs } = await fetchJsonTimed(
        "https://api.kraken.com/0/public/Ticker?pair=USDCUSD,USDTUSD,XBTUSD,ETHUSD,SOLUSD",
        undefined,
        timeoutMs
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
        const px = roundN(mid, dec);
        pushVenueQuote(venueQuotesBySym, sym, "kraken", px);
        if (!quotes[sym] || sym === "USDC" || sym === "USDT") {
          quotes[sym] = {
            sym,
            price: px,
            bid: roundN(effBid, dec),
            ask: roundN(effAsk, dec),
            spreadBps,
            venue: "kraken",
            latencyMs,
          };
        }
        if (sym === "SOL") {
          solPricesByVenue.push({ venue: "Kraken", price: px });
        }
        ok++;
      }
      if (ok > 0) activeSourceSet.add("Kraken");
    })(),

    // 2. Hyperliquid allMids (single POST covers BTC, ETH, SOL, DOGE)
    (async () => {
      const { data, latencyMs } = await fetchJsonTimed(
        "https://api.hyperliquid.xyz/info",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ type: "allMids" }),
        },
        timeoutMs
      );
      const mids = data as Record<string, string>;
      if (!mids || typeof mids !== "object") return;
      let ok = 0;
      for (const sym of CORE_SPOT_SYMS) {
        const pxRaw = Number(mids[sym]);
        if (!Number.isFinite(pxRaw) || pxRaw <= 0) continue;
        const px = roundN(pxRaw, sym === "DOGE" ? 6 : 4);
        pushVenueQuote(venueQuotesBySym, sym, "hyperliquid", px);
        if (!quotes[sym]) {
          const halfSpread = sym === "DOGE" ? 0.0005 : 0.0002;
          quotes[sym] = {
            sym,
            price: px,
            bid: roundN(px * (1 - halfSpread), sym === "DOGE" ? 6 : 4),
            ask: roundN(px * (1 + halfSpread), sym === "DOGE" ? 6 : 4),
            spreadBps: roundN(halfSpread * 2 * 10_000, 2),
            venue: "hyperliquid",
            latencyMs,
          };
        }
        if (sym === "SOL") {
          solPricesByVenue.push({ venue: "Hyperliquid", price: px });
        }
        ok++;
      }
      if (ok > 0) activeSourceSet.add("Hyperliquid");
    })(),

    // 3. Jupiter v1 Quote (SOL -> USDC)
    (async () => {
      const { data, latencyMs } = await fetchJsonTimed(
        "https://lite-api.jup.ag/swap/v1/quote?inputMint=So11111111111111111111111111111111111111112&outputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=1000000000&slippageBps=50",
        undefined,
        timeoutMs
      );
      const q = data as { outAmount?: string; priceImpactPct?: string };
      const solPxRaw = Number(q?.outAmount || 0) / 1e6;
      if (Number.isFinite(solPxRaw) && solPxRaw > 0) {
        const solPx = roundN(solPxRaw, 4);
        pushVenueQuote(venueQuotesBySym, "SOL", "jupiter", solPx);
        solPricesByVenue.push({ venue: "Jupiter", price: solPx });
        if (!quotes.SOL) {
          const impBps = Math.max(1, roundN(Number(q?.priceImpactPct || 0) * 10_000, 2));
          quotes.SOL = {
            sym: "SOL",
            price: solPx,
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

    // 4. Meteora DLMM SOL-USDC live pool telemetry
    (async () => {
      const { data } = await fetchJsonTimed(
        "https://dlmm.datapi.meteora.ag/pools?page=1&page_size=1&query=SOL-USDC",
        undefined,
        timeoutMs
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
        pushVenueQuote(venueQuotesBySym, "SOL", "meteora", price);
        solPricesByVenue.push({ venue: "Meteora DLMM", price });
      }
      activeSourceSet.add("Meteora DLMM");
    })(),
  ];

  const deepTasks: Promise<void>[] =
    mode === "DEEP_SYNC"
      ? CORE_SPOT_SYMS.map(async (sym) => {
          const instId = `${sym}-USDT`;
          const [tk, c1, c4] = await Promise.allSettled([
            fetchJsonTimed(`https://www.okx.com/api/v5/market/ticker?instId=${instId}`, undefined, timeoutMs),
            fetchJsonTimed(`https://www.okx.com/api/v5/market/candles?instId=${instId}&bar=1H&limit=65`, undefined, timeoutMs),
            fetchJsonTimed(`https://www.okx.com/api/v5/market/candles?instId=${instId}&bar=4H&limit=65`, undefined, timeoutMs),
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
                const dec = sym === "DOGE" ? 6 : 4;
                const effBid = bid > 0 ? bid : mid * 0.9998;
                const effAsk = ask > 0 ? ask : mid * 1.0002;
                const spreadBps = roundN(((effAsk - effBid) / mid) * 10_000, 2);
                const px = roundN(mid, dec);
                pushVenueQuote(venueQuotesBySym, sym, "okx", px);
                quotes[sym] = {
                  sym,
                  price: px,
                  bid: roundN(effBid, dec),
                  ask: roundN(effAsk, dec),
                  spreadBps: Math.max(0.2, spreadBps),
                  venue: "okx",
                  latencyMs: tk.value.latencyMs,
                };
                activeSourceSet.add("OKX");
                if (sym === "SOL") {
                  solPricesByVenue.push({ venue: "OKX", price: px });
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
        })
      : [];

  await Promise.allSettled([...fastTasks, ...deepTasks]);

  // Coinbase Exchange candle fallback ONLY during DEEP_SYNC
  if (mode === "DEEP_SYNC") {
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
            { headers: { "User-Agent": "VetoDeskForwardTest/1.0" } },
            timeoutMs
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
    fetchMode: mode,
    quotes,
    venueQuotesBySym,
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
