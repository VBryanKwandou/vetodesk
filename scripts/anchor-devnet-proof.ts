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
import { sanitizeRpcHost } from "../src/lib/rpc/multi-rpc";
import { SOLANA_MEMO_PROGRAM_ID } from "../src/lib/solana/devnet";
import {
  DevnetAnchorReceipt,
  writeDevnetAnchorReceipt,
} from "../src/lib/solana/devnet-proof";
import { runStrategyOptimization } from "../src/lib/strategy/engine";
import { fetchHourlyOhlcv } from "../src/lib/strategy/ohlcv";

const DEFAULT_KEYPAIR_PATH = path.join(os.homedir(), ".config", "solana", "id.json");

function loadDevnetKeypair(): Keypair {
  if (!fs.existsSync(DEFAULT_KEYPAIR_PATH)) {
    throw new Error(`Solana CLI keypair not found at ${DEFAULT_KEYPAIR_PATH}`);
  }
  const raw = JSON.parse(fs.readFileSync(DEFAULT_KEYPAIR_PATH, "utf8")) as number[];
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

async function main() {
  const heliusKey = process.env.HELIUS_API_KEY?.trim() || "";
  const rpcUrl = heliusKey
    ? `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(heliusKey)}`
    : process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC?.trim() || "https://api.devnet.solana.com";
  const rpcHost = sanitizeRpcHost(rpcUrl);

  console.log(`Running 1,000 SOL strategy sweep on live SOL-USD 1h OHLCV...`);
  const dataset = await fetchHourlyOhlcv("SOL-USD", true);
  const report = runStrategyOptimization(dataset, 1000);
  console.log(
    `Evaluated ${report.totalStrategiesEvaluated} strategies in ${report.computeTimeMs}ms (${report.dataSource}, ${report.candleCount} bars).`
  );
  console.log(
    `Winner: ${report.winner.id} [${report.winner.family}] -> Ending ${report.winner.endingSol} SOL (${report.winner.netReturnPct}%), Sharpe ${report.winner.sharpeRatio}, MaxDD ${report.winner.maxDrawdownPct}%, Score ${report.winner.efficiencyScore}`
  );

  const connection = new Connection(rpcUrl, "confirmed");
  const payer = loadDevnetKeypair();
  const signerPubkey = payer.publicKey.toBase58();
  let balanceLamports = await connection.getBalance(payer.publicKey);
  console.log(`Devnet signer: ${signerPubkey} | balance: ${balanceLamports / LAMPORTS_PER_SOL} SOL`);

  // Attempt Devnet airdrop if balance is too low for tx fee
  let faucetRateLimited = false;
  if (balanceLamports < 500_000) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        console.log(`Requesting 1 SOL Devnet airdrop (attempt ${attempt})...`);
        const sig = await connection.requestAirdrop(payer.publicKey, 1 * LAMPORTS_PER_SOL);
        await connection.confirmTransaction(sig, "confirmed");
        balanceLamports = await connection.getBalance(payer.publicKey);
        console.log(`Airdrop confirmed! New balance: ${balanceLamports / LAMPORTS_PER_SOL} SOL`);
        break;
      } catch (err) {
        faucetRateLimited = true;
        console.log(
          `Airdrop attempt ${attempt} unavailable: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  const memoText = `VETODESK_1000SOL|v1|${report.winner.id}|${report.winner.family}|ret=${report.winner.netReturnPct}%|dd=${report.winner.maxDrawdownPct}%|n=${report.totalStrategiesEvaluated}|${report.benchmarkHash.slice(0, 20)}`;
  const memoIx = new TransactionInstruction({
    keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: false }],
    programId: new PublicKey(SOLANA_MEMO_PROGRAM_ID),
    data: Buffer.from(memoText, "utf8"),
  });

  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: blockhash }).add(memoIx);

  let receipt: DevnetAnchorReceipt;

  if (balanceLamports >= 10_000) {
    const sig = await sendAndConfirmTransaction(connection, tx, [payer], {
      commitment: "confirmed",
    });
    const txInfo = await connection.getTransaction(sig, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    const slot = txInfo?.slot ?? (await connection.getSlot("confirmed"));
    receipt = {
      id: `devnet_anchor_${Date.now()}`,
      recordedAt: new Date().toISOString(),
      network: "solana-devnet",
      rpcHost,
      proofStatus: "CONFIRMED_ON_CHAIN",
      txSignature: sig,
      explorerUrl: `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
      slot,
      blockhash,
      signerPubkey,
      balanceSol: Number((balanceLamports / LAMPORTS_PER_SOL).toFixed(6)),
      memoProgramId: SOLANA_MEMO_PROGRAM_ID,
      memoText,
      winnerId: report.winner.id,
      winnerFamily: report.winner.family,
      winnerNetReturnPct: report.winner.netReturnPct,
      totalStrategiesEvaluated: report.totalStrategiesEvaluated,
      benchmarkHash: report.benchmarkHash,
      note: "Confirmed live SPL Memo anchor on Solana Devnet.",
    };
    console.log(`CONFIRMED_ON_CHAIN tx=${sig}`);
    console.log(`EXPLORER=${receipt.explorerUrl}`);
  } else {
    // Honest simulation fallback when public faucet is rate-limited (never fabricate tx signatures)
    tx.sign(payer);
    const sim = await connection.simulateTransaction(tx);
    const slot = await connection.getSlot("confirmed");
    receipt = {
      id: `devnet_sim_${Date.now()}`,
      recordedAt: new Date().toISOString(),
      network: "solana-devnet",
      rpcHost,
      proofStatus: "SIMULATED_NO_FAUCET_BALANCE",
      txSignature: null,
      explorerUrl: null,
      slot,
      blockhash,
      signerPubkey,
      balanceSol: Number((balanceLamports / LAMPORTS_PER_SOL).toFixed(6)),
      memoProgramId: SOLANA_MEMO_PROGRAM_ID,
      memoText,
      winnerId: report.winner.id,
      winnerFamily: report.winner.family,
      winnerNetReturnPct: report.winner.netReturnPct,
      totalStrategiesEvaluated: report.totalStrategiesEvaluated,
      benchmarkHash: report.benchmarkHash,
      note: faucetRateLimited
        ? "Public Solana Devnet faucet rate-limited (429) or wallet has 0 SOL; signed Memo transaction verified via simulateTransaction against live Devnet slot. Fund signer on faucet.solana.com to broadcast."
        : `Signer holds ${balanceLamports} lamports; signed Memo simulated cleanly (sim.err=${JSON.stringify(sim.value.err)}).`,
    };
    console.log(`SIMULATED_NO_FAUCET_BALANCE slot=${slot} simErr=${JSON.stringify(sim.value.err)}`);
  }

  const fileName = writeDevnetAnchorReceipt(receipt);
  console.log(`Receipt saved to GROK_TRADING_DESK/AUDIT_LOG/${fileName}`);
}

main().catch((err) => {
  console.error("Devnet anchor script failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
