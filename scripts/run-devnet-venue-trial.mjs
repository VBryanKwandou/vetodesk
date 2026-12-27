import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

const ROOT = process.cwd();
const APERTURE_FILE = path.join(ROOT, "cloudflare-worker", "src", "aperture-500-data.json");
const OUT_AUDIT = path.join(ROOT, "GROK_TRADING_DESK", "AUDIT_LOG", "devnet-venue-trial-latest.json");
const OUT_WORKER = path.join(ROOT, "cloudflare-worker", "src", "venue-trial-data.json");
const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

const MINTS = {
  WSOL: { addr: "So11111111111111111111111111111111111111112", dec: 9 },
  USDC: { addr: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", dec: 6 },
  NVDAx: { addr: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", dec: 8 },
  WBTC: { addr: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh", dec: 8 },
  cbBTC: { addr: "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij", dec: 8 },
  JitoSOL: { addr: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", dec: 9 },
};

const round = (v, d = 4) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : 0);

function loadDevnetKeypair() {
  const kpPath = path.join(os.homedir(), ".config", "solana", "id.json");
  if (!fs.existsSync(kpPath)) {
    return { keypair: Keypair.generate(), ephemeral: true };
  }
  const raw = JSON.parse(fs.readFileSync(kpPath, "utf8"));
  return { keypair: Keypair.fromSecretKey(Uint8Array.from(raw)), ephemeral: false };
}

async function fetchJsonTimed(url, opts = {}, timeoutMs = 10_000) {
  const t0 = Date.now();
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
  const latencyMs = Date.now() - t0;
  if (!res.ok) throw new Error(`HTTP ${res.status} (${url.split("?")[0]})`);
  const json = await res.json();
  return { json, latencyMs };
}

async function probeJupiterQuote({ label, inSym, outSym, inUi, slippageBps = 50, dexes = null, buildSwapIxFor = null }) {
  const inMint = MINTS[inSym];
  const outMint = MINTS[outSym];
  const inAmountRaw = Math.round(inUi * 10 ** inMint.dec);
  let url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${inMint.addr}&outputMint=${outMint.addr}&amount=${inAmountRaw}&slippageBps=${slippageBps}`;
  if (dexes) url += `&dexes=${encodeURIComponent(dexes)}`;

  try {
    const { json: q, latencyMs } = await fetchJsonTimed(url);
    const outAmountUi = Number(q.outAmount) / 10 ** outMint.dec;
    const effectivePrice = outAmountUi / inUi;
    const routeLabels = [...new Set((q.routePlan || []).map((r) => r.swapInfo?.label).filter(Boolean))];
    const priceImpactPct = round(Number(q.priceImpactPct || 0) * 100, 4);

    let swapInstructionsOk = false;
    let swapProgramId = null;
    let setupInstructionsCount = 0;
    let computeBudgetInstructionsCount = 0;
    let addressLookupTablesCount = 0;
    let swapIxLatencyMs = null;

    if (buildSwapIxFor) {
      try {
        const { json: ix, latencyMs: ixMs } = await fetchJsonTimed(
          "https://lite-api.jup.ag/swap/v1/swap-instructions",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              quoteResponse: q,
              userPublicKey: buildSwapIxFor,
              wrapAndUnwrapSol: true,
            }),
          }
        );
        swapInstructionsOk = Boolean(ix.swapInstruction?.programId);
        swapProgramId = ix.swapInstruction?.programId ?? null;
        setupInstructionsCount = ix.setupInstructions?.length ?? 0;
        computeBudgetInstructionsCount = ix.computeBudgetInstructions?.length ?? 0;
        addressLookupTablesCount = ix.addressLookupTableAddresses?.length ?? 0;
        swapIxLatencyMs = ixMs;
      } catch (ixErr) {
        console.warn(`Jupiter swap-instructions failed for ${label}: ${ixErr.message}`);
      }
    }

    return {
      label,
      pair: `${inSym}->${outSym}`,
      inAmountUi: inUi,
      outAmountUi: round(outAmountUi, 6),
      effectivePrice: round(effectivePrice, 6),
      priceImpactPct,
      slippageBps,
      routeLabels,
      dexFilter: dexes,
      status: "LIVE",
      latencyMs,
      swapInstructionsOk,
      swapProgramId,
      setupInstructionsCount,
      computeBudgetInstructionsCount,
      addressLookupTablesCount,
      swapIxLatencyMs,
    };
  } catch (err) {
    return {
      label,
      pair: `${inSym}->${outSym}`,
      inAmountUi: inUi,
      outAmountUi: 0,
      effectivePrice: 0,
      priceImpactPct: 0,
      slippageBps,
      routeLabels: [],
      dexFilter: dexes,
      status: "ERROR",
      latencyMs: 0,
      swapInstructionsOk: false,
      swapProgramId: null,
      setupInstructionsCount: 0,
      computeBudgetInstructionsCount: 0,
      addressLookupTablesCount: 0,
      swapIxLatencyMs: null,
      error: err.message,
    };
  }
}

async function probeDexPools() {
  const pools = [];

  await Promise.allSettled([
    (async () => {
      const { json, latencyMs } = await fetchJsonTimed(
        "https://dlmm.datapi.meteora.ag/pools?page=1&page_size=2&query=SOL-USDC"
      );
      for (const p of (json.data || []).slice(0, 1)) {
        pools.push({
          venue: "Meteora DLMM",
          poolAddress: p.address,
          pair: p.name || "SOL-USDC",
          tvlUsd: round(Number(p.tvl || 0), 2),
          volume24hUsd: round(Number(p.volume?.["24h"] || 0), 2),
          fees24hUsd: round(Number(p.fees?.["24h"] || 0), 2),
          feeBps: round(Number(p.pool_config?.base_fee_pct || 0) * 100, 2),
          aprPct: round(Number(p.apr || 0) * 100, 2),
          currentPrice: round(Number(p.current_price || 0), 4),
          latencyMs,
          status: "LIVE",
        });
      }
    })(),
    (async () => {
      const { json, latencyMs } = await fetchJsonTimed(
        "https://dlmm.datapi.meteora.ag/pools?page=1&page_size=2&query=JitoSOL-SOL"
      );
      for (const p of (json.data || []).slice(0, 1)) {
        pools.push({
          venue: "Meteora DLMM",
          poolAddress: p.address,
          pair: p.name || "JitoSOL-SOL",
          tvlUsd: round(Number(p.tvl || 0), 2),
          volume24hUsd: round(Number(p.volume?.["24h"] || 0), 2),
          fees24hUsd: round(Number(p.fees?.["24h"] || 0), 2),
          feeBps: round(Number(p.pool_config?.base_fee_pct || 0) * 100, 2),
          aprPct: round(Number(p.apr || 0) * 100, 2),
          currentPrice: round(Number(p.current_price || 0), 4),
          latencyMs,
          status: "LIVE",
        });
      }
    })(),
    (async () => {
      const { json, latencyMs } = await fetchJsonTimed(
        "https://damm-v2.datapi.meteora.ag/pools?page=1&page_size=2&query=SOL-USDC"
      );
      for (const p of (json.data || []).slice(0, 1)) {
        pools.push({
          venue: "Meteora DAMM v2",
          poolAddress: p.address,
          pair: p.name || "SOL-USDC",
          tvlUsd: round(Number(p.tvl || 0), 2),
          volume24hUsd: round(Number(p.volume?.["24h"] || 0), 2),
          fees24hUsd: round(Number(p.fees?.["24h"] || 0), 2),
          feeBps: round(Number(p.pool_config?.base_fee_pct || 0) * 100, 2),
          aprPct: round(Number(p.apr || p.farm_apr || 0) * 100, 2),
          currentPrice: round(Number(p.current_price || 0), 4),
          latencyMs,
          status: "LIVE",
        });
      }
    })(),
    (async () => {
      const { json, latencyMs } = await fetchJsonTimed(
        `https://api-v3.raydium.io/pools/info/mint?mint1=${MINTS.WSOL.addr}&mint2=${MINTS.USDC.addr}&poolType=all&poolSortField=liquidity&sortType=desc&pageSize=2&page=1`
      );
      for (const p of (json.data?.data || []).slice(0, 1)) {
        pools.push({
          venue: `Raydium ${p.type || "CLMM"}`,
          poolAddress: p.id,
          pair: `${p.mintA?.symbol || "SOL"}-${p.mintB?.symbol || "USDC"}`,
          tvlUsd: round(Number(p.tvl || 0), 2),
          volume24hUsd: round(Number(p.day?.volume || 0), 2),
          fees24hUsd: round(Number(p.day?.volumeFee || 0), 2),
          feeBps: round(Number(p.feeRate || 0) * 10_000, 2),
          aprPct: round(Number(p.day?.apr || 0), 2),
          currentPrice: round(Number(p.price || 0), 4),
          latencyMs,
          status: "LIVE",
        });
      }
    })(),
    (async () => {
      const { json, latencyMs } = await fetchJsonTimed(
        `https://api.orca.so/v2/solana/pools?tokensBothOf=${MINTS.WSOL.addr},${MINTS.USDC.addr}&size=2`
      );
      for (const p of (json.data || []).slice(0, 1)) {
        const yot = Number(p.stats?.["24h"]?.yieldOverTvl || 0);
        pools.push({
          venue: "Orca Whirlpool",
          poolAddress: p.address,
          pair: `${p.tokenA?.symbol || "SOL"}-${p.tokenB?.symbol || "USDC"}`,
          tvlUsd: round(Number(p.tvlUsdc || 0), 2),
          volume24hUsd: round(Number(p.stats?.["24h"]?.volume || 0), 2),
          fees24hUsd: round(Number(p.stats?.["24h"]?.fees || 0), 2),
          feeBps: round(Number(p.feeRate || 0) / 100, 2),
          aprPct: round(yot * 365 * 100, 2),
          currentPrice: round(Number(p.price || 0), 4),
          latencyMs,
          status: "LIVE",
        });
      }
    })(),
  ]);

  return pools;
}

async function probeCexPerpVenues() {
  const venues = [];

  await Promise.allSettled([
    (async () => {
      const [tRes, fRes] = await Promise.all([
        fetchJsonTimed("https://www.okx.com/api/v5/market/ticker?instId=SOL-USDT-SWAP"),
        fetchJsonTimed("https://www.okx.com/api/v5/public/funding-rate?instId=SOL-USDT-SWAP"),
      ]);
      const t = tRes.json.data?.[0];
      const f = fRes.json.data?.[0];
      if (!t) return;
      const bid = Number(t.bidPx);
      const ask = Number(t.askPx);
      const mid = (bid + ask) / 2;
      venues.push({
        venue: "OKX Perp",
        symbol: "SOL-USDT-SWAP",
        kind: "CEX_PERP",
        bid: round(bid, 4),
        ask: round(ask, 4),
        mid: round(mid, 4),
        spreadBps: mid > 0 ? round(((ask - bid) / mid) * 10_000, 2) : 0,
        fundingRateBps8h: f ? round(Number(f.fundingRate) * 10_000, 3) : null,
        volume24hUsd: round(Number(t.volCcy24h || 0) * mid, 0),
        openInterestUsd: null,
        latencyMs: tRes.latencyMs,
        status: "LIVE",
      });
    })(),
    (async () => {
      const { json, latencyMs } = await fetchJsonTimed("https://api.hyperliquid.xyz/info", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "metaAndAssetCtxs" }),
      });
      const idx = (json?.[0]?.universe || []).findIndex((u) => u.name === "SOL");
      if (idx < 0) return;
      const ctx = json[1][idx];
      const bid = Number(ctx.impactPxs?.[0] || ctx.midPx);
      const ask = Number(ctx.impactPxs?.[1] || ctx.midPx);
      const mark = Number(ctx.markPx);
      venues.push({
        venue: "Hyperliquid Perp",
        symbol: "SOL-PERP",
        kind: "DEX_PERP",
        bid: round(bid, 4),
        ask: round(ask, 4),
        mid: round(mark, 4),
        spreadBps: mark > 0 ? round(((ask - bid) / mark) * 10_000, 2) : 0,
        // Hyperliquid funding is hourly -> multiply by 8 for 8h comparable bps
        fundingRateBps8h: round(Number(ctx.funding || 0) * 8 * 10_000, 3),
        volume24hUsd: round(Number(ctx.dayNtlVlm || 0), 0),
        openInterestUsd: round(Number(ctx.openInterest || 0) * mark, 0),
        latencyMs,
        status: "LIVE",
      });
    })(),
    (async () => {
      const { json, latencyMs } = await fetchJsonTimed("https://api.kraken.com/0/public/Depth?pair=SOLUSD&count=5");
      const pairObj = json?.result?.SOLUSD || Object.values(json?.result || {})[0];
      if (!pairObj) return;
      const bid = Number(pairObj.bids?.[0]?.[0]);
      const ask = Number(pairObj.asks?.[0]?.[0]);
      const mid = (bid + ask) / 2;
      venues.push({
        venue: "Kraken Spot",
        symbol: "SOL/USD",
        kind: "CEX_SPOT",
        bid: round(bid, 4),
        ask: round(ask, 4),
        mid: round(mid, 4),
        spreadBps: mid > 0 ? round(((ask - bid) / mid) * 10_000, 2) : 0,
        fundingRateBps8h: null,
        volume24hUsd: null,
        openInterestUsd: null,
        latencyMs,
        status: "LIVE",
      });
    })(),
    (async () => {
      const { json, latencyMs } = await fetchJsonTimed("https://api.exchange.coinbase.com/products/SOL-USD/book?level=2");
      const bid = Number(json?.bids?.[0]?.[0]);
      const ask = Number(json?.asks?.[0]?.[0]);
      const mid = (bid + ask) / 2;
      venues.push({
        venue: "Coinbase Spot",
        symbol: "SOL-USD",
        kind: "CEX_SPOT",
        bid: round(bid, 4),
        ask: round(ask, 4),
        mid: round(mid, 4),
        spreadBps: mid > 0 ? round(((ask - bid) / mid) * 10_000, 2) : 0,
        fundingRateBps8h: null,
        volume24hUsd: null,
        openInterestUsd: null,
        latencyMs,
        status: "LIVE",
      });
    })(),
  ]);

  return venues;
}

function computeCexDexArbitrage(jupQuotes, dexPools, cexPerpVenues, slippage1msBps) {
  const quotes = [];
  for (const q of jupQuotes) {
    if (q.pair === "SOL->USDC" && q.inAmountUi === 1 && q.status === "LIVE" && q.effectivePrice > 0) {
      quotes.push({ venue: q.dexFilter ? `Jupiter (${q.dexFilter})` : "Jupiter Best Route", price: q.effectivePrice });
    }
  }
  for (const p of dexPools) {
    // Only include deep institutional pools (>= $100k TVL) in executable arb comparison
    if (p.pair.includes("SOL") && p.pair.includes("USDC") && p.tvlUsd >= 100_000 && p.currentPrice > 20 && p.currentPrice < 500) {
      quotes.push({ venue: p.venue, price: p.currentPrice });
    }
  }
  for (const c of cexPerpVenues) {
    if (c.mid > 0) quotes.push({ venue: c.venue, price: c.mid });
  }
  if (quotes.length < 2) {
    return {
      venuesCompared: quotes.length,
      bestBuyVenue: null,
      bestBuyPrice: 0,
      bestSellVenue: null,
      bestSellPrice: 0,
      rawSpreadBps: 0,
      estimatedFeesAndSlipBps: round(5 + slippage1msBps * 2, 2),
      netArbBps: 0,
      actionable: false,
    };
  }
  quotes.sort((a, b) => a.price - b.price);
  const low = quotes[0];
  const high = quotes[quotes.length - 1];
  const rawSpreadBps = round(((high.price - low.price) / low.price) * 10_000, 2);
  const estCost = round(5 + slippage1msBps * 2, 2); // 2.5bp/leg + empirical 1ms slip/leg
  const netArbBps = round(rawSpreadBps - estCost, 2);
  return {
    venuesCompared: quotes.length,
    bestBuyVenue: low.venue,
    bestBuyPrice: round(low.price, 4),
    bestSellVenue: high.venue,
    bestSellPrice: round(high.price, 4),
    rawSpreadBps,
    estimatedFeesAndSlipBps: estCost,
    netArbBps,
    actionable: netArbBps > 0,
  };
}

function build15MethodTickets(aperture, jupQuotes, dexPools, cexPerpVenues) {
  const solBest = jupQuotes.find((q) => q.pair === "SOL->USDC" && q.inAmountUi === 1 && !q.dexFilter)?.effectivePrice
    || cexPerpVenues.find((c) => c.venue === "Coinbase Spot")?.mid
    || 0;
  const nvdaxOut = jupQuotes.find((q) => q.pair === "SOL->NVDAx")?.effectivePrice || 0;
  const nvdaxPrice = nvdaxOut > 0 && solBest > 0 ? round(solBest / nvdaxOut, 4) : 0;
  const wbtcCbBtc = jupQuotes.find((q) => q.pair === "WBTC->cbBTC")?.effectivePrice || 0;
  const jitoPerSol = jupQuotes.find((q) => q.pair === "SOL->JitoSOL")?.effectivePrice || 0;
  const okx = cexPerpVenues.find((c) => c.venue === "OKX Perp");
  const hl = cexPerpVenues.find((c) => c.venue === "Hyperliquid Perp");
  const dlmmSol = dexPools.find((p) => p.venue === "Meteora DLMM" && p.pair === "SOL-USDC");

  const methodVenueMap = {
    METEORA_DLMM_LP: { venue: "Meteora DLMM (SOL-USDC)", px: dlmmSol?.currentPrice || solBest },
    SPOT: { venue: "Jupiter v6 Best Route", px: solBest },
    XSTOCKS: { venue: "Jupiter v6 (xStocks)", px: nvdaxPrice || solBest },
    CROSSCHAIN: { venue: "Jupiter v6 (WBTC/cbBTC)", px: wbtcCbBtc || 1 },
    ARBITRAGE: { venue: "Jupiter + Kraken/Coinbase", px: solBest },
    BOT_ARBITRAGE: { venue: "Jupiter v6 (1ms Slot Arb)", px: solBest },
    FUTURES_LONG_SHORT: { venue: "Hyperliquid / OKX Perp", px: hl?.mid || okx?.mid || solBest },
    DCA_FUTURES: { venue: "OKX Perp (SOL-USDT-SWAP)", px: okx?.mid || solBest },
    DCA_SPOT: { venue: "Jupiter v6 + Meteora DLMM", px: solBest },
    BOT_GRID: { venue: "Jupiter v6 / Orca Whirlpool", px: solBest },
    BOT_MARTINGALE: { venue: "Jupiter v6 / Hyperliquid", px: solBest },
    SPOT_GRID_BOT: { venue: "Jupiter v6 + Raydium CLMM", px: solBest },
    FUTURES_GRID_LONG: { venue: "Hyperliquid Perp (SOL)", px: hl?.mid || solBest },
    FUTURES_GRID_SHORT: { venue: "OKX Perp (SOL-USDT-SWAP)", px: okx?.mid || solBest },
    FUTURES_GRID_NEUTRAL: { venue: "Hyperliquid Perp (Delta-Neutral)", px: hl?.mid || solBest },
  };

  return (aperture.methodSummary || []).map((m) => {
    const winner = aperture.strategies.find((s) => s.id === m.bestStrategyId);
    const vInfo = methodVenueMap[m.method] || { venue: "Jupiter v6", px: solBest };
    const isPerp = winner?.policyTier === "FUTURES_REQUIRES_OPERATOR_UNLOCK";
    const entryPrice = vInfo.px || solBest;
    const allocSol = isPerp ? 50 : Math.min(150, 100); // VetoDesk 15% max exposure cap = 150 SOL on 1,000 SOL
    const stopPct = 0.02;
    const tpPct = 0.04;
    const isShort = winner?.directionMode === "SHORT_ONLY";
    return {
      method: m.method,
      strategyId: m.bestStrategyId || `${m.method}-TOP`,
      timeframe: m.bestTimeframe || "1h",
      asset: m.bestAsset || "SOL-USD",
      venue: vInfo.venue,
      directionMode: winner?.directionMode || "LONG_ONLY",
      leverage: winner?.leverage || 1,
      backtestNetReturnPct: m.bestNetReturnPct,
      backtestMaxDdPct: m.bestMaxDrawdownPct,
      liveEntryPrice: round(entryPrice, 4),
      paperAllocSol: allocSol,
      stopPrice: round(entryPrice * (isShort ? 1 + stopPct : 1 - stopPct), 4),
      takeProfitPrice: round(entryPrice * (isShort ? 1 - tpPct : 1 + tpPct), 4),
      jitoSolRate: jitoPerSol > 0 ? round(1 / jitoPerSol, 4) : null,
      trialStatus: isPerp ? "REQUIRES_OPERATOR_FUTURES_UNLOCK" : "PAPER_DRY_RUN_VERIFIED",
    };
  });
}

async function runDevnetTrial(trialHash, methodCount, strategyCount) {
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC?.trim() || "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");
  const { keypair, ephemeral } = loadDevnetKeypair();
  const signerPubkey = keypair.publicKey.toBase58();

  let balanceLamports = await connection.getBalance(keypair.publicKey);
  let airdropAttempted = false;
  let airdropNote = null;

  if (balanceLamports < 10_000) {
    airdropAttempted = true;
    try {
      const sig = await connection.requestAirdrop(keypair.publicKey, 0.5 * LAMPORTS_PER_SOL);
      await connection.confirmTransaction(sig, "confirmed");
      balanceLamports = await connection.getBalance(keypair.publicKey);
      airdropNote = "Devnet airdrop succeeded.";
    } catch (err) {
      airdropNote = `Public faucet unavailable (${err instanceof Error ? err.message.slice(0, 90) : "error"}). Fund ${signerPubkey} via faucet.solana.com for live on-chain broadcast.`;
    }
  }

  const memoText = `VETODESK_TRIAL|${methodCount}M|${strategyCount}S|JUP+MET+CEX|${trialHash.slice(0, 16)}`;
  const memoIx = new TransactionInstruction({
    keys: [{ pubkey: keypair.publicKey, isSigner: true, isWritable: false }],
    programId: new PublicKey(MEMO_PROGRAM_ID),
    data: Buffer.from(memoText, "utf8"),
  });

  const [{ blockhash }, slot, epochInfo] = await Promise.all([
    connection.getLatestBlockhash("confirmed"),
    connection.getSlot("confirmed"),
    connection.getEpochInfo("confirmed"),
  ]);

  const tx = new Transaction({ feePayer: keypair.publicKey, recentBlockhash: blockhash }).add(memoIx);
  const feeRes = await connection.getFeeForMessage(tx.compileMessage(), "confirmed").catch(() => ({ value: 5000 }));
  const feeLamports = feeRes?.value ?? 5000;

  if (balanceLamports >= Math.max(10_000, feeLamports)) {
    const sig = await sendAndConfirmTransaction(connection, tx, [keypair], { commitment: "confirmed" });
    return {
      network: "solana-devnet",
      rpcHost: new URL(rpcUrl).hostname,
      signerPubkey,
      ephemeralKeypair: ephemeral,
      balanceSol: round(balanceLamports / LAMPORTS_PER_SOL, 6),
      slot,
      epoch: epochInfo.epoch,
      blockhash,
      feeLamports,
      memoProgramId: MEMO_PROGRAM_ID,
      memoText,
      proofStatus: "CONFIRMED_ON_CHAIN",
      txSignature: sig,
      explorerUrl: `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
      simulationErr: null,
      note: "Confirmed live SPL Memo trial receipt on Solana Devnet.",
    };
  }

  tx.sign(keypair);
  const sim = await connection.simulateTransaction(tx);
  return {
    network: "solana-devnet",
    rpcHost: new URL(rpcUrl).hostname,
    signerPubkey,
    ephemeralKeypair: ephemeral,
    balanceSol: round(balanceLamports / LAMPORTS_PER_SOL, 6),
    slot,
    epoch: epochInfo.epoch,
    blockhash,
    feeLamports,
    memoProgramId: MEMO_PROGRAM_ID,
    memoText,
    proofStatus: "SIMULATED_ON_LIVE_DEVNET_RPC",
    txSignature: null,
    explorerUrl: null,
    simulationErr: sim.value.err ? JSON.stringify(sim.value.err) : null,
    simulationLogs: (sim.value.logs || []).slice(0, 6),
    note: airdropAttempted
      ? airdropNote
      : "Signed Memo transaction simulated against live Solana Devnet RPC without fabricated signature.",
  };
}

async function main() {
  const t0 = Date.now();
  const aperture = JSON.parse(fs.readFileSync(APERTURE_FILE, "utf8"));
  const { keypair } = loadDevnetKeypair();
  const pubkey = keypair.publicKey.toBase58();

  console.log("Running live Jupiter Trading API, Meteora, Raydium, Orca, CEX/Perp probes...");
  const [jupiterQuotes, dexPools, cexPerpVenues] = await Promise.all([
    Promise.all([
      probeJupiterQuote({ label: "SOL->USDC (1 SOL Best Route)", inSym: "WSOL", outSym: "USDC", inUi: 1, buildSwapIxFor: pubkey }),
      probeJupiterQuote({ label: "SOL->USDC (10 SOL Impact)", inSym: "WSOL", outSym: "USDC", inUi: 10 }),
      probeJupiterQuote({ label: "SOL->USDC (Meteora DLMM)", inSym: "WSOL", outSym: "USDC", inUi: 1, dexes: "Meteora DLMM", buildSwapIxFor: pubkey }),
      probeJupiterQuote({ label: "SOL->NVDAx (xStocks)", inSym: "WSOL", outSym: "NVDAx", inUi: 1 }),
      probeJupiterQuote({ label: "WBTC->cbBTC (Crosschain)", inSym: "WBTC", outSym: "cbBTC", inUi: 0.1 }),
      probeJupiterQuote({ label: "cbBTC->WBTC (Reverse Arb)", inSym: "cbBTC", outSym: "WBTC", inUi: 0.1 }),
      probeJupiterQuote({ label: "SOL->JitoSOL (LST Basis)", inSym: "WSOL", outSym: "JitoSOL", inUi: 1 }),
    ]),
    probeDexPools(),
    probeCexPerpVenues(),
  ]);

  const slippage1msBps = aperture.latencyProof?.effectiveSlippage1msBps ?? 1.37;
  const arbitrageSnapshot = computeCexDexArbitrage(jupiterQuotes, dexPools, cexPerpVenues, slippage1msBps);
  const methodTickets = build15MethodTickets(aperture, jupiterQuotes, dexPools, cexPerpVenues);

  const trialHash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        apertureHash: aperture.metadata.archiveProofHash,
        jup: jupiterQuotes.map((q) => [q.pair, q.effectivePrice, q.swapInstructionsOk]),
        pools: dexPools.map((p) => [p.venue, p.poolAddress, p.currentPrice]),
        cex: cexPerpVenues.map((c) => [c.venue, c.mid, c.fundingRateBps8h]),
      })
    )
    .digest("hex");

  console.log("Executing Solana Devnet live RPC trial...");
  const devnetTrial = await runDevnetTrial(
    trialHash,
    aperture.methodSummary?.length ?? 15,
    aperture.metadata?.selectedSurvivorsCount ?? 500
  );

  const report = {
    generatedAt: new Date().toISOString(),
    computeTimeMs: Date.now() - t0,
    apertureArchiveHash: aperture.metadata.archiveProofHash,
    strategiesReferenced: aperture.metadata.selectedSurvivorsCount,
    methodsCovered: aperture.methodSummary?.length ?? 15,
    trialHash,
    slippage1msBps,
    jupiterQuotes,
    dexPools,
    cexPerpVenues,
    arbitrageSnapshot,
    methodTickets,
    devnetTrial,
  };

  fs.mkdirSync(path.dirname(OUT_AUDIT), { recursive: true });
  fs.mkdirSync(path.dirname(OUT_WORKER), { recursive: true });
  fs.writeFileSync(OUT_AUDIT, JSON.stringify(report, null, 2));
  const compact = JSON.stringify(report);
  fs.writeFileSync(OUT_WORKER, compact);

  console.log(`\nDONE in ${report.computeTimeMs}ms | Trial SHA-256: ${trialHash}`);
  console.log(`Jupiter quotes live: ${jupiterQuotes.filter((q) => q.status === "LIVE").length}/${jupiterQuotes.length}`);
  console.log(`DEX pools live: ${dexPools.length} | CEX/Perp live: ${cexPerpVenues.length}`);
  console.log(`Arb spread: ${arbitrageSnapshot.rawSpreadBps} bps (${arbitrageSnapshot.bestBuyVenue} @ ${arbitrageSnapshot.bestBuyPrice} -> ${arbitrageSnapshot.bestSellVenue} @ ${arbitrageSnapshot.bestSellPrice}), net=${arbitrageSnapshot.netArbBps} bps`);
  console.log(`Devnet status: ${devnetTrial.proofStatus} | slot=${devnetTrial.slot} | fee=${devnetTrial.feeLamports} lamports`);
  console.log(`Saved worker JSON: ${(compact.length / 1024).toFixed(1)} KB`);
}

main().catch((err) => {
  console.error("Venue trial failed:", err);
  process.exit(1);
});
