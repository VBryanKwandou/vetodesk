import { readFolderJsonFiles, writeTimestampedJson } from "@/lib/desk/storage";

export interface DevnetAnchorReceipt {
  id: string;
  recordedAt: string;
  network: "solana-devnet";
  rpcHost: string;
  proofStatus: "CONFIRMED_ON_CHAIN" | "SIMULATED_NO_FAUCET_BALANCE";
  txSignature: string | null;
  explorerUrl: string | null;
  slot: number | null;
  blockhash: string | null;
  signerPubkey: string;
  balanceSol: number;
  memoProgramId: string;
  memoText: string;
  winnerId: string;
  winnerFamily: string;
  winnerNetReturnPct: number;
  totalStrategiesEvaluated: number;
  benchmarkHash: string;
  note: string;
  fileName?: string;
}

export function writeDevnetAnchorReceipt(receipt: DevnetAnchorReceipt): string {
  return writeTimestampedJson("AUDIT_LOG", `devnet_proof_${receipt.winnerId}`, receipt);
}

export function getLatestDevnetProof(): DevnetAnchorReceipt | null {
  const files = readFolderJsonFiles<Record<string, unknown>>("AUDIT_LOG");
  const receipts = files
    .filter((f) => f.network === "solana-devnet" && typeof f.memoText === "string")
    .reverse();
  if (receipts.length === 0) return null;
  return receipts[0] as unknown as DevnetAnchorReceipt;
}
