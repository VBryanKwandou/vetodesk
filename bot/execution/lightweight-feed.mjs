// Lightweight HTTP price fetcher for standalone bot execution (0% Vercel compute).
// Fetches only minimal JSON quotes from Jupiter v1, OKX, Kraken, and Frankfurter ECB.

const JUP_MINTS = {
  SOL: { addr: "So11111111111111111111111111111111111111112", dec: 9 },
  USDC: { addr: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", dec: 6 },
  NVDAx: { addr: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", dec: 8 },
  BONK: { addr: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", dec: 5 },
  WIF: { addr: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", dec: 6 },
};

async function getJson(url, timeoutMs = 8000) {
  const t0 = Date.now();
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "VetoDeskBot/1.0" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return { json, latencyMs: Date.now() - t0 };
}

export async function fetchLightweightQuotes() {
  const quotes = {};
  const sourceStatus = {};

  await Promise.allSettled([
    // 1. OKX spot tickers (Crypto Majors & Micin)
    (async () => {
      const pairs = [
        ["BTC", "BTC-USDT"],
        ["ETH", "ETH-USDT"],
        ["SOL", "SOL-USDT"],
        ["XRP", "XRP-USDT"],
        ["BNB", "BNB-USDT"],
        ["DOGE", "DOGE-USDT"],
        ["SHIB", "SHIB-USDT"],
        ["PEPE", "PEPE-USDT"],
      ];
      let ok = 0;
      await Promise.allSettled(
        pairs.map(async ([sym, instId]) => {
          const { json, latencyMs } = await getJson(
            `https://www.okx.com/api/v5/market/ticker?instId=${instId}`
          );
          const d = json?.data?.[0];
          if (!d) return;
          const bid = Number(d.bidPx);
          const ask = Number(d.askPx);
          const mid = (bid + ask) / 2;
          if (!(mid > 0)) return;
          quotes[sym] = {
            sym,
            venue: "okx",
            priceUsd: mid,
            bid,
            ask,
            spreadBps: Number((((ask - bid) / mid) * 10_000).toFixed(2)),
            latencyMs,
          };
          ok++;
        })
      );
      sourceStatus.okx = `${ok}/${pairs.length} LIVE`;
    })(),

    // 2. Kraken stablecoin pegs (USDC/USD, USDT/USD)
    (async () => {
      const { json, latencyMs } = await getJson(
        "https://api.kraken.com/0/public/Ticker?pair=USDCUSD,USDTUSD"
      );
      const res = json?.result || {};
      let ok = 0;
      for (const [k, sym] of [
        ["USDCUSD", "USDC"],
        ["USDTZUSD", "USDT"],
        ["USDTUSD", "USDT"],
      ]) {
        const row = res[k];
        if (!row) continue;
        const bid = Number(row.b?.[0]);
        const ask = Number(row.a?.[0]);
        const mid = (bid + ask) / 2;
        if (mid > 0) {
          quotes[sym] = {
            sym,
            venue: "kraken",
            priceUsd: mid,
            bid,
            ask,
            spreadBps: Number((((ask - bid) / mid) * 10_000).toFixed(2)),
            latencyMs,
          };
          ok++;
        }
      }
      sourceStatus.kraken = `${ok} pegs LIVE`;
    })(),

    // 3. Frankfurter ECB Forex rates
    (async () => {
      const { json, latencyMs } = await getJson(
        "https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,JPY,AUD,CHF"
      );
      const rates = json?.rates || {};
      let ok = 0;
      if (rates.EUR > 0) {
        quotes.EURUSD = { sym: "EURUSD", venue: "ecb-frankfurter", priceUsd: Number((1 / rates.EUR).toFixed(5)), bid: null, ask: null, spreadBps: 1.5, latencyMs };
        ok++;
      }
      if (rates.GBP > 0) {
        quotes.GBPUSD = { sym: "GBPUSD", venue: "ecb-frankfurter", priceUsd: Number((1 / rates.GBP).toFixed(5)), bid: null, ask: null, spreadBps: 1.5, latencyMs };
        ok++;
      }
      if (rates.JPY > 0) {
        quotes.USDJPY = { sym: "USDJPY", venue: "ecb-frankfurter", priceUsd: Number(rates.JPY.toFixed(3)), bid: null, ask: null, spreadBps: 1.5, latencyMs };
        ok++;
      }
      if (rates.AUD > 0) {
        quotes.AUDUSD = { sym: "AUDUSD", venue: "ecb-frankfurter", priceUsd: Number((1 / rates.AUD).toFixed(5)), bid: null, ask: null, spreadBps: 1.8, latencyMs };
        ok++;
      }
      if (rates.CHF > 0) {
        quotes.USDCHF = { sym: "USDCHF", venue: "ecb-frankfurter", priceUsd: Number(rates.CHF.toFixed(5)), bid: null, ask: null, spreadBps: 1.8, latencyMs };
        ok++;
      }
      sourceStatus.frankfurterFx = `${ok}/5 LIVE`;
    })(),

    // 4. Jupiter v1 Solana quotes (SOL->USDC, SOL->NVDAx, SOL->BONK, SOL->WIF)
    (async () => {
      const { json: solUsdc, latencyMs } = await getJson(
        `https://lite-api.jup.ag/swap/v1/quote?inputMint=${JUP_MINTS.SOL.addr}&outputMint=${JUP_MINTS.USDC.addr}&amount=1000000000&slippageBps=50`
      );
      const solUsd = Number(solUsdc.outAmount || 0) / 1e6;
      if (solUsd > 0) {
        quotes.SOL_JUP = {
          sym: "SOL",
          venue: "jupiter-v1",
          priceUsd: Number(solUsd.toFixed(4)),
          bid: null,
          ask: null,
          spreadBps: Number((Number(solUsdc.priceImpactPct || 0) * 10_000).toFixed(2)),
          latencyMs,
          routeLabels: Array.from(
            new Set((solUsdc.routePlan || []).map((r) => r.swapInfo?.label).filter(Boolean))
          ),
        };
        const extras = [
          ["NVDA", "NVDAx"],
          ["BONK", "BONK"],
          ["WIF", "WIF"],
        ];
        await Promise.allSettled(
          extras.map(async ([targetSym, jKey]) => {
            const outM = JUP_MINTS[jKey];
            const { json, latencyMs: ms } = await getJson(
              `https://lite-api.jup.ag/swap/v1/quote?inputMint=${JUP_MINTS.SOL.addr}&outputMint=${outM.addr}&amount=1000000000&slippageBps=50`
            );
            const outUi = Number(json.outAmount || 0) / 10 ** outM.dec;
            if (outUi > 0) {
              quotes[targetSym] = {
                sym: targetSym,
                venue: "jupiter-v1",
                priceUsd: solUsd / outUi,
                bid: null,
                ask: null,
                spreadBps: Number((Number(json.priceImpactPct || 0) * 10_000).toFixed(2)),
                latencyMs: ms,
              };
            }
          })
        );
      }
      sourceStatus.jupiter = solUsd > 0 ? "LIVE" : "UNAVAILABLE";
    })(),
  ]);

  return { fetchedAt: new Date().toISOString(), quotes, sourceStatus };
}
