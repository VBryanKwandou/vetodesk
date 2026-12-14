const DEFAULT_DEVNET_RPC = "https://api.devnet.solana.com";
export const SOLANA_MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

export interface SolanaDevnetTelemetry {
  rpcUrl: string;
  healthy: boolean;
  slot: number | null;
  blockHeight: number | null;
  epoch: number | null;
  latestBlockhash: string | null;
  solanaCoreVersion: string | null;
  latencyMs: number;
  fetchedAt: string;
  error?: string;
}

async function rpcCall<T>(
  rpcUrl: string,
  method: string,
  params: unknown[] = []
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Solana RPC HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: T; error?: { message: string } };
    if (json.error) {
      throw new Error(json.error.message);
    }
    if (json.result === undefined) {
      throw new Error("Empty RPC result");
    }
    return json.result;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchSolanaDevnetTelemetry(): Promise<SolanaDevnetTelemetry> {
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC || DEFAULT_DEVNET_RPC;
  const t0 = Date.now();
  try {
    const [epochInfo, blockhashRes, versionRes] = await Promise.all([
      rpcCall<{ absoluteSlot: number; blockHeight: number; epoch: number }>(
        rpcUrl,
        "getEpochInfo"
      ),
      rpcCall<{ value: { blockhash: string } }>(rpcUrl, "getLatestBlockhash", [
        { commitment: "finalized" },
      ]),
      rpcCall<{ "solana-core"?: string }>(rpcUrl, "getVersion"),
    ]);

    return {
      rpcUrl,
      healthy: true,
      slot: epochInfo.absoluteSlot,
      blockHeight: epochInfo.blockHeight,
      epoch: epochInfo.epoch,
      latestBlockhash: blockhashRes.value.blockhash,
      solanaCoreVersion: versionRes["solana-core"] ?? null,
      latencyMs: Date.now() - t0,
      fetchedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      rpcUrl,
      healthy: false,
      slot: null,
      blockHeight: null,
      epoch: null,
      latestBlockhash: null,
      solanaCoreVersion: null,
      latencyMs: Date.now() - t0,
      fetchedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : "Solana Devnet RPC unreachable",
    };
  }
}

export function buildAuditMemoPayload(auditId: string, entryHash: string): {
  programId: string;
  memoText: string;
  explorerDevnetClusterUrl: string;
} {
  const memoText = `VETODESK_AUDIT|v1|${auditId}|${entryHash}`;
  return {
    programId: SOLANA_MEMO_PROGRAM_ID,
    memoText,
    explorerDevnetClusterUrl: "https://explorer.solana.com/?cluster=devnet",
  };
}
