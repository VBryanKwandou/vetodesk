import { fetchLiveMarketSnapshots } from "@/lib/desk/market-feed";

export type RpcLaneStatus = "LIVE" | "FALLBACK_LIVE" | "MISSING_KEY" | "ERROR";

export interface RpcLaneTelemetry {
  id:
    | "rpcfast-solana"
    | "rpcfast-eth"
    | "helius-solana"
    | "solana-devnet"
    | "eth-public";
  label: string;
  chain: "SOLANA_MAINNET" | "SOLANA_DEVNET" | "ETHEREUM_MAINNET";
  endpointHost: string;
  status: RpcLaneStatus;
  mode: "AUTHENTICATED" | "PUBLIC_DEVNET_FALLBACK" | "PUBLIC_FALLBACK";
  keyConfigured: boolean;
  latencyMs: number;
  blockOrSlot: number | null;
  epoch: number | null;
  priorityFeeOrGas: string | null;
  latestBlockhash: string | null;
  coreVersion: string | null;
  error?: string;
}

export interface MultiRpcHealthReport {
  fetchedAt: string;
  allPrimaryLive: boolean;
  lanes: RpcLaneTelemetry[];
  openPriceSources: Array<{
    venue: string;
    liveAssets: number;
    sampleSolPrice: number | null;
    avgLatencyMs: number;
  }>;
}

export function sanitizeRpcHost(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname;
  } catch {
    const stripped = rawUrl.split("?")[0] ?? "unknown-host";
    return stripped.replace(/^https?:\/\//i, "").split("/")[0] || "unknown-host";
  }
}

async function postJsonRpc<T>(
  url: string,
  method: string,
  params: unknown[] = [],
  timeoutMs = 5000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "VetoDesk/1.0",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: T; error?: { message?: string } };
    if (json.error) {
      throw new Error(json.error.message || "RPC error");
    }
    if (json.result === undefined) {
      throw new Error("Empty RPC result");
    }
    return json.result;
  } finally {
    clearTimeout(timer);
  }
}

async function probeSolanaLane(params: {
  id: RpcLaneTelemetry["id"];
  label: string;
  chain: "SOLANA_MAINNET" | "SOLANA_DEVNET";
  url: string;
  mode: RpcLaneTelemetry["mode"];
  keyConfigured: boolean;
  statusWhenOk: RpcLaneStatus;
}): Promise<RpcLaneTelemetry> {
  const t0 = Date.now();
  const host = sanitizeRpcHost(params.url);
  try {
    const [epochInfo, versionRes, feesRes] = await Promise.all([
      postJsonRpc<{ absoluteSlot: number; epoch: number }>(params.url, "getEpochInfo"),
      postJsonRpc<{ "solana-core"?: string }>(params.url, "getVersion"),
      postJsonRpc<Array<{ prioritizationFee: number }>>(
        params.url,
        "getRecentPrioritizationFees"
      ).catch(() => []),
    ]);

    let latestBlockhash: string | null = null;
    if (params.chain === "SOLANA_DEVNET") {
      const bh = await postJsonRpc<{ value: { blockhash: string } }>(
        params.url,
        "getLatestBlockhash",
        [{ commitment: "finalized" }]
      ).catch(() => null);
      latestBlockhash = bh?.value.blockhash ?? null;
    }

    const sortedFees = feesRes
      .map((f) => f.prioritizationFee)
      .filter((v) => Number.isFinite(v))
      .sort((a, b) => a - b);
    const medianFee =
      sortedFees.length > 0 ? sortedFees[Math.floor(sortedFees.length / 2)] : null;

    return {
      id: params.id,
      label: params.label,
      chain: params.chain,
      endpointHost: host,
      status: params.statusWhenOk,
      mode: params.mode,
      keyConfigured: params.keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: epochInfo.absoluteSlot,
      epoch: epochInfo.epoch,
      priorityFeeOrGas:
        medianFee !== null ? `${medianFee} microLamports/CU` : null,
      latestBlockhash,
      coreVersion: versionRes["solana-core"] ?? null,
    };
  } catch (err) {
    return {
      id: params.id,
      label: params.label,
      chain: params.chain,
      endpointHost: host,
      status: "ERROR",
      mode: params.mode,
      keyConfigured: params.keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: null,
      epoch: null,
      priorityFeeOrGas: null,
      latestBlockhash: null,
      coreVersion: null,
      error: err instanceof Error ? err.message : "RPC request failed",
    };
  }
}

async function probeEthereumLane(params: {
  id: RpcLaneTelemetry["id"];
  label: string;
  url: string;
  mode: RpcLaneTelemetry["mode"];
  keyConfigured: boolean;
  statusWhenOk: RpcLaneStatus;
}): Promise<RpcLaneTelemetry> {
  const t0 = Date.now();
  const host = sanitizeRpcHost(params.url);
  try {
    const [blockHex, gasHex] = await Promise.all([
      postJsonRpc<string>(params.url, "eth_blockNumber", []),
      postJsonRpc<string>(params.url, "eth_gasPrice", []),
    ]);
    const blockNumber = Number.parseInt(blockHex, 16);
    const gasWei = Number.parseInt(gasHex, 16);
    const gasGwei = Number.isFinite(gasWei) ? (gasWei / 1e9).toFixed(2) : null;

    return {
      id: params.id,
      label: params.label,
      chain: "ETHEREUM_MAINNET",
      endpointHost: host,
      status: params.statusWhenOk,
      mode: params.mode,
      keyConfigured: params.keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: Number.isFinite(blockNumber) ? blockNumber : null,
      epoch: null,
      priorityFeeOrGas: gasGwei ? `${gasGwei} Gwei` : null,
      latestBlockhash: null,
      coreVersion: null,
    };
  } catch (err) {
    return {
      id: params.id,
      label: params.label,
      chain: "ETHEREUM_MAINNET",
      endpointHost: host,
      status: "ERROR",
      mode: params.mode,
      keyConfigured: params.keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: null,
      epoch: null,
      priorityFeeOrGas: null,
      latestBlockhash: null,
      coreVersion: null,
      error: err instanceof Error ? err.message : "ETH RPC request failed",
    };
  }
}

export async function fetchMultiRpcHealth(): Promise<MultiRpcHealthReport> {
  const solRpcFastKey = process.env.RPCFAST_SOLANA_API_KEY?.trim() || "";
  const ethRpcFastKey = process.env.RPCFAST_ETH_API_KEY?.trim() || "";
  const heliusKey = process.env.HELIUS_API_KEY?.trim() || "";
  const devnetUrl = process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC?.trim() || "https://api.devnet.solana.com";

  const lanesPromise = Promise.all([
    solRpcFastKey
      ? probeSolanaLane({
          id: "rpcfast-solana",
          label: "RPC Fast Solana Mainnet",
          chain: "SOLANA_MAINNET",
          url: `https://solana-rpc.rpcfast.com/?api_key=${encodeURIComponent(solRpcFastKey)}`,
          mode: "AUTHENTICATED",
          keyConfigured: true,
          statusWhenOk: "LIVE",
        })
      : Promise.resolve<RpcLaneTelemetry>({
          id: "rpcfast-solana",
          label: "RPC Fast Solana Mainnet",
          chain: "SOLANA_MAINNET",
          endpointHost: "solana-rpc.rpcfast.com",
          status: "MISSING_KEY",
          mode: "AUTHENTICATED",
          keyConfigured: false,
          latencyMs: 0,
          blockOrSlot: null,
          epoch: null,
          priorityFeeOrGas: null,
          latestBlockhash: null,
          coreVersion: null,
          error: "Set RPCFAST_SOLANA_API_KEY in server environment.",
        }),

    ethRpcFastKey
      ? probeEthereumLane({
          id: "rpcfast-eth",
          label: "RPC Fast Ethereum Mainnet",
          url: `https://eth-mainnet.rpcfast.com?api_key=${encodeURIComponent(ethRpcFastKey)}`,
          mode: "AUTHENTICATED",
          keyConfigured: true,
          statusWhenOk: "LIVE",
        })
      : Promise.resolve<RpcLaneTelemetry>({
          id: "rpcfast-eth",
          label: "RPC Fast Ethereum Mainnet",
          chain: "ETHEREUM_MAINNET",
          endpointHost: "eth-mainnet.rpcfast.com",
          status: "MISSING_KEY",
          mode: "AUTHENTICATED",
          keyConfigured: false,
          latencyMs: 0,
          blockOrSlot: null,
          epoch: null,
          priorityFeeOrGas: null,
          latestBlockhash: null,
          coreVersion: null,
          error: "Set RPCFAST_ETH_API_KEY in server environment.",
        }),

    heliusKey
      ? probeSolanaLane({
          id: "helius-solana",
          label: "Helius Solana Free RPC (Devnet)",
          chain: "SOLANA_DEVNET",
          url: `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(heliusKey)}`,
          mode: "AUTHENTICATED",
          keyConfigured: true,
          statusWhenOk: "LIVE",
        })
      : probeSolanaLane({
          id: "helius-solana",
          label: "Helius Solana Free Slot (Public Devnet Fallback)",
          chain: "SOLANA_DEVNET",
          url: devnetUrl,
          mode: "PUBLIC_DEVNET_FALLBACK",
          keyConfigured: false,
          statusWhenOk: "FALLBACK_LIVE",
        }),

    probeSolanaLane({
      id: "solana-devnet",
      label: "Solana Devnet Public RPC",
      chain: "SOLANA_DEVNET",
      url: devnetUrl,
      mode: "PUBLIC_FALLBACK",
      keyConfigured: false,
      statusWhenOk: "LIVE",
    }),

    probeEthereumLane({
      id: "eth-public",
      label: "Ethereum Public Fallback RPC",
      url: "https://ethereum-rpc.publicnode.com",
      mode: "PUBLIC_FALLBACK",
      keyConfigured: false,
      statusWhenOk: "LIVE",
    }),
  ]);

  const pricesPromise = fetchLiveMarketSnapshots(
    ["BTC-USD", "ETH-USD", "SOL-USD", "AVAX-USD", "LINK-USD", "SUI-USD"],
    false
  );

  const [lanes, snapshots] = await Promise.all([lanesPromise, pricesPromise]);

  const venueStats = new Map<
    string,
    { count: number; totalLatency: number; solPrice: number | null }
  >();
  for (const snap of snapshots) {
    for (const q of snap.venues) {
      const current = venueStats.get(q.venue) ?? {
        count: 0,
        totalLatency: 0,
        solPrice: null,
      };
      current.count += 1;
      current.totalLatency += q.latencyMs;
      if (snap.asset === "SOL-USD") {
        current.solPrice = q.last;
      }
      venueStats.set(q.venue, current);
    }
  }

  const openPriceSources = ["coinbase", "kraken", "defillama", "coingecko", "binance"]
    .map((venue) => {
      const s = venueStats.get(venue);
      return {
        venue,
        liveAssets: s?.count ?? 0,
        sampleSolPrice: s?.solPrice ?? null,
        avgLatencyMs: s && s.count > 0 ? Math.round(s.totalLatency / s.count) : 0,
      };
    })
    .filter((item) => item.liveAssets > 0 || item.venue !== "binance");

  const allPrimaryLive = lanes.every(
    (lane) => lane.status === "LIVE" || lane.status === "FALLBACK_LIVE"
  );

  return {
    fetchedAt: new Date().toISOString(),
    allPrimaryLive,
    lanes,
    openPriceSources,
  };
}
