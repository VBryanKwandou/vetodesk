import {
  assertAgentCapability,
  assertPipelineTransition,
  computeSha256,
  computeTicketIntegrityHash,
  verifyTicketIntegrityHash,
} from "../../src/lib/desk/guards";
import { EXCHANGE_BY_ID } from "../../src/lib/exchanges/catalog";
import {
  encryptVaultJson,
  looksLikePrivateKeyOrMnemonic,
  maskApiKey,
  randomHex,
  sha256Hex,
  verifyPasswordPbkdf2,
} from "../../src/lib/security/crypto";
import {
  previewDexRouteLive,
  probeAllExchangesPublicConnectivity,
  verifyExchangeCredentialsLive,
} from "./exchange-connectors";
import { getSql, recordNeonAuditEvent, requireAuthSession } from "./neon-db";
import { fetchLiveMarketSnapshots } from "../../src/lib/desk/market-feed";
import type {
  AuditRecord,
  CandidateSetup,
  DailyReport,
  DeskDashboard,
  DeskLockState,
  MarketSnapshot,
  OperatorPolicy,
  PaperPosition,
  RejectedRecord,
  ResearchMemo,
  SkepticReview,
  SkepticVerdict,
  TradeTicket,
  WorkspaceFolder,
} from "../../src/lib/desk/types";
import type { MultiRpcHealthReport, RpcLaneTelemetry } from "../../src/lib/rpc/multi-rpc";
import { buildAuditMemoPayload, SOLANA_MEMO_PROGRAM_ID } from "../../src/lib/solana/devnet";
import { runStrategyOptimization } from "../../src/lib/strategy/engine";
import { fetchHourlyOhlcv, type StrategyAsset } from "../../src/lib/strategy/ohlcv";
import { INITIAL_DEVNET_PROOF, OPERATOR_POLICY } from "./seed-data";
import aperture500Data from "./aperture-500-data.json";
import venueTrialData from "./venue-trial-data.json";
import bot10yData from "./bot-10y-data.json";
import mtfStressData from "./mtf-stress-data.json";
import forwardTestData from "./forward-test-data.json";
import {
  createInitialForwardSession,
  evaluateForwardTestTick,
  needsDeepCandleSync,
  shouldThrottleScheduledTick,
} from "../../src/lib/forward-test/engine";
import { fetchForwardMarketBundle } from "../../src/lib/forward-test/market-fetcher";
import type {
  ForwardTestSessionState,
  ForwardTradeRecord,
  ForwardTriggerSource,
} from "../../src/lib/forward-test/types";
import type {
  Aperture500Report,
  Bot10YReport,
  CexPerpSnapshot,
  DexPoolSnapshot,
  JupiterQuoteTrial,
  VenueTrialReport,
} from "../../src/lib/strategy/types";

interface KVNamespaceBinding {
  get(key: string, type: "json"): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number }): Promise<{ keys: Array<{ name: string }> }>;
}

export interface Env {
  DESK_KV: KVNamespaceBinding;
  NEON_DATABASE_URL?: string;
  EXCHANGE_VAULT_KEY?: string;
  RPCFAST_SOLANA_API_KEY?: string;
  RPCFAST_ETH_API_KEY?: string;
  HELIUS_API_KEY?: string;
  NEXT_PUBLIC_SOLANA_DEVNET_RPC?: string;
}

const FOLDERS: readonly WorkspaceFolder[] = [
  "INBOX",
  "RESEARCH",
  "TICKETS",
  "REJECTED",
  "POSITIONS",
  "AUDIT_LOG",
  "DAILY_REPORTS",
] as const;

const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-[A-Za-z0-9]{20,}/,
  /gsk_[A-Za-z0-9]{20,}/,
  /ghp_[A-Za-z0-9]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

function sanitizeRpcHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return (rawUrl.split("?")[0] ?? "unknown-host").replace(/^https?:\/\//i, "").split("/")[0] || "unknown-host";
  }
}

function shortHex(bytes = 3): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function tsKey(prefixId: string): string {
  const d = new Date();
  const pad = (n: number, l = 2) => String(n).padStart(l, "0");
  const ts = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}-${pad(d.getUTCMilliseconds(), 3)}`;
  const safe = prefixId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  return `${ts}_${safe}.json`;
}

function jsonResponse(
  data: unknown,
  status: number,
  cfColo: string,
  cacheControl = "no-store"
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "X-Execution-Runtime": "cloudflare-workers",
      "X-CF-Colo": cfColo,
      "X-Vercel-CPU-Seconds": "0",
      "Cache-Control": cacheControl,
    },
  });
}

async function kvPutFolderRecord<T>(
  env: Env,
  folder: WorkspaceFolder,
  prefixId: string,
  payload: T
): Promise<string> {
  const serialized = JSON.stringify(payload, null, 2);
  for (const pat of SECRET_PATTERNS) {
    if (pat.test(serialized)) {
      throw new Error("Refused write: credential pattern detected.");
    }
  }
  const fileName = tsKey(prefixId);
  await env.DESK_KV.put(`${folder}/${fileName}`, serialized);
  return fileName;
}

async function kvListFolder<T extends object>(
  env: Env,
  folder: WorkspaceFolder
): Promise<Array<T & { fileName: string }>> {
  const listed = await env.DESK_KV.list({ prefix: `${folder}/`, limit: 120 });
  const names = listed.keys.map((k) => k.name).sort();
  const tail = names.slice(-60);
  const items: Array<T & { fileName: string }> = [];
  const fetched = await Promise.all(
    tail.map(async (fullKey) => {
      const val = (await env.DESK_KV.get(fullKey, "json")) as T | null;
      return val ? { ...val, fileName: fullKey.slice(folder.length + 1) } : null;
    })
  );
  for (const row of fetched) {
    if (row) items.push(row);
  }
  return items;
}

function latestById<T extends { id: string }>(items: T[]): T[] {
  const m = new Map<string, T>();
  for (const item of items) m.set(item.id, item);
  return Array.from(m.values()).reverse();
}

async function kvGetLockState(env: Env): Promise<DeskLockState> {
  const val = (await env.DESK_KV.get("META/desk-lock-state.json", "json")) as DeskLockState | null;
  if (val) return val;
  return {
    status: "ACTIVE",
    reason: "Desk initialized within operator parameters on Cloudflare Workers.",
    updatedAt: new Date().toISOString(),
    updatedBy: "CLOUDFLARE_EDGE_STARTUP",
  };
}

async function kvSetLockState(env: Env, state: DeskLockState): Promise<void> {
  await env.DESK_KV.put("META/desk-lock-state.json", JSON.stringify(state, null, 2));
}

async function kvWorkspaceIndex(env: Env): Promise<Record<WorkspaceFolder, string[]>> {
  const out = {} as Record<WorkspaceFolder, string[]>;
  await Promise.all(
    FOLDERS.map(async (folder) => {
      const listed = await env.DESK_KV.list({ prefix: `${folder}/`, limit: 120 });
      out[folder] = listed.keys
        .map((k) => k.name.slice(folder.length + 1))
        .filter((f) => f.endsWith(".json"))
        .sort()
        .reverse();
    })
  );
  return out;
}

async function kvReadCollections(env: Env) {
  const [candidatesRaw, researchRaw, ticketsRaw, rejectedRaw, positionsRaw, auditRaw, reportsRaw] =
    await Promise.all([
      kvListFolder<CandidateSetup>(env, "INBOX"),
      kvListFolder<ResearchMemo | SkepticReview>(env, "RESEARCH"),
      kvListFolder<TradeTicket>(env, "TICKETS"),
      kvListFolder<RejectedRecord>(env, "REJECTED"),
      kvListFolder<PaperPosition>(env, "POSITIONS"),
      kvListFolder<AuditRecord>(env, "AUDIT_LOG"),
      kvListFolder<DailyReport>(env, "DAILY_REPORTS"),
    ]);

  const memos = latestById(researchRaw.filter((r): r is ResearchMemo & { fileName: string } => "thesis" in r));
  const skepticReviews = researchRaw
    .filter((r): r is SkepticReview & { fileName: string } => "checks" in r)
    .reverse();

  return {
    candidates: latestById(candidatesRaw),
    memos,
    skepticReviews,
    tickets: latestById(ticketsRaw),
    rejectedRecords: rejectedRaw.reverse(),
    positions: latestById(positionsRaw),
    auditLog: auditRaw.filter((a) => "eventType" in a).reverse(),
    dailyReports: reportsRaw.reverse(),
  };
}

async function appendAudit(
  env: Env,
  input: {
    asset: string;
    eventType: AuditRecord["eventType"];
    originalSignal: string;
    evidenceUsed: string[];
    agentDecisions: AuditRecord["agentDecisions"];
    policy: OperatorPolicy;
    remainingDailyRiskUsd: number;
    approvalStatus: string;
    executionResult: string;
    finalOutcome: string;
    failedAssumptions: string[];
    whatShouldBlockNextTime: string;
  }
): Promise<AuditRecord> {
  assertAgentCapability("LOGGER", "APPEND_AUDIT_LOG");
  const core = {
    id: `aud_${input.asset.replace("-", "").toLowerCase()}_${shortHex(3)}`,
    timestamp: new Date().toISOString(),
    asset: input.asset,
    eventType: input.eventType,
    originalSignal: input.originalSignal,
    evidenceUsed: input.evidenceUsed.length > 0 ? input.evidenceUsed : ["N/A"],
    agentDecisions: input.agentDecisions,
    riskLimits: {
      maxRiskPerTradeUsd: input.policy.maxRiskPerTradeUsd,
      dailyLossLimitUsd: input.policy.dailyLossLimitUsd,
      maxTotalExposureUsd: input.policy.maxTotalExposureUsd,
      leverageForbidden: input.policy.leverageForbidden,
      remainingDailyRiskUsd: Number(input.remainingDailyRiskUsd.toFixed(2)),
    },
    approvalStatus: input.approvalStatus,
    executionResult: input.executionResult,
    finalOutcome: input.finalOutcome,
    failedAssumptions: input.failedAssumptions,
    whatShouldBlockNextTime: input.whatShouldBlockNextTime,
  };
  const entryHash = computeSha256(core);
  const record: AuditRecord = { ...core, entryHash };
  const fileName = await kvPutFolderRecord(env, "AUDIT_LOG", record.id, record);
  return { ...record, fileName };
}

function computeDailyMetrics(positions: PaperPosition[], snapshots: MarketSnapshot[], policy: OperatorPolicy) {
  const todayUtc = new Date().toISOString().slice(0, 10);
  const snapByAsset = new Map(snapshots.map((s) => [s.asset, s]));
  const openPositions = positions.filter((p) => p.status === "OPEN");
  const closedToday = positions.filter((p) => p.status === "CLOSED" && (p.closedAt ?? "").startsWith(todayUtc));
  const realizedPnlUsd = closedToday.reduce((sum, p) => sum + (p.realizedPnlUsd ?? 0), 0);
  let unrealizedPnlUsd = 0;
  for (const pos of openPositions) {
    const snap = snapByAsset.get(pos.asset);
    if (!snap || snap.medianPrice <= 0) continue;
    unrealizedPnlUsd += (pos.direction === "LONG" ? snap.medianPrice - pos.entryPrice : pos.entryPrice - snap.medianPrice) * pos.units;
  }
  const dailyDrawdownUsd = Math.max(0, -realizedPnlUsd);
  const openRiskUsd = openPositions.reduce((sum, p) => sum + p.maxLossUsd, 0);
  const openExposureUsd = openPositions.reduce((sum, p) => sum + p.sizeUsd, 0);
  return {
    todayUtc,
    openPositions,
    realizedPnlUsd: Number(realizedPnlUsd.toFixed(2)),
    unrealizedPnlUsd: Number(unrealizedPnlUsd.toFixed(2)),
    dailyPnlUsd: Number((realizedPnlUsd + unrealizedPnlUsd).toFixed(2)),
    remainingRiskUsd: Number(Math.max(0, policy.dailyLossLimitUsd - dailyDrawdownUsd - openRiskUsd).toFixed(2)),
    remainingExposureUsd: Number(Math.max(0, policy.maxTotalExposureUsd - openExposureUsd).toFixed(2)),
  };
}

async function getDashboard(env: Env, forceRefresh = false): Promise<DeskDashboard> {
  const policy = OPERATOR_POLICY;
  const [snapshots, collections, lockState] = await Promise.all([
    fetchLiveMarketSnapshots(policy.allowedMarketsAndAssets, forceRefresh),
    kvReadCollections(env),
    kvGetLockState(env),
  ]);
  const metrics = computeDailyMetrics(collections.positions, snapshots, policy);
  const awaitingTickets = collections.tickets.filter((t) => t.approvalStatus === "AWAITING_APPROVAL");
  const resolvedCandidateIds = new Set<string>([
    ...collections.rejectedRecords.map((r) => r.candidateId),
    ...collections.tickets.map((t) => t.pipelineTrace.scoutId),
  ]);
  const activeCandidates = collections.candidates.filter(
    (c) => !resolvedCandidateIds.has(c.id) && new Date(c.signalValidUntil).getTime() > Date.now()
  );

  return {
    generatedAt: new Date().toISOString(),
    policy,
    lockState,
    summary: {
      activeCandidates: activeCandidates.length,
      challenged: collections.rejectedRecords.filter((r) => r.verdict === "CHALLENGED").length,
      rejected: collections.rejectedRecords.filter((r) => r.verdict !== "CHALLENGED").length,
      awaitingApproval: awaitingTickets.length,
      openPositions: metrics.openPositions.length,
      dailyPnlUsd: metrics.dailyPnlUsd,
      remainingRiskUsd: metrics.remainingRiskUsd,
      remainingExposureUsd: metrics.remainingExposureUsd,
      systemStatus: lockState.status,
    },
    marketSnapshots: snapshots,
    inboxCandidates: collections.candidates,
    researchMemos: collections.memos,
    skepticReviews: collections.skepticReviews,
    tickets: collections.tickets,
    rejectedRecords: collections.rejectedRecords,
    positions: collections.positions,
    auditLog: collections.auditLog,
    dailyReports: collections.dailyReports,
  };
}

async function runEdgeScan(env: Env, focusAsset?: string) {
  const policy = OPERATOR_POLICY;
  const lockState = await kvGetLockState(env);
  const snapshots = await fetchLiveMarketSnapshots(policy.allowedMarketsAndAssets, true);
  const collectionsBefore = await kvReadCollections(env);
  const metricsBefore = computeDailyMetrics(collectionsBefore.positions, snapshots, policy);

  if (lockState.status === "LOCKED") {
    const audit = await appendAudit(env, {
      asset: focusAsset ?? "DESK",
      eventType: "RISK_REJECTED",
      originalSignal: "Scan attempted while desk is LOCKED.",
      evidenceUsed: [`Lock reason: ${lockState.reason}`],
      agentDecisions: { risk: "LOCKED_NO_NEW_RISK" },
      policy,
      remainingDailyRiskUsd: metricsBefore.remainingRiskUsd,
      approvalStatus: "LOCKED",
      executionResult: "NO_TRADE",
      finalOutcome: "HALTED_DESK_LOCKED",
      failedAssumptions: [lockState.reason],
      whatShouldBlockNextTime: "Require explicit operator restart approval before resuming scans.",
    });
    return {
      dashboard: await getDashboard(env, false),
      traces: [],
      skippedAssets: [{ asset: "ALL", reason: audit.finalOutcome }],
    };
  }

  assertAgentCapability("SCOUT", "SURFACE_CANDIDATE");
  const traces: Array<{
    asset: string;
    candidate: CandidateSetup;
    memo: ResearchMemo;
    skeptic: SkepticReview | null;
    ticket: TradeTicket | null;
    finalStageOutcome: string;
    auditRecord: AuditRecord;
  }> = [];
  const skippedAssets: Array<{ asset: string; reason: string }> = [];

  for (const snap of snapshots) {
    if (focusAsset && focusAsset !== "ALL" && snap.asset !== focusAsset) continue;
    if (snap.liveVenueCount === 0 || snap.medianPrice <= 0) {
      skippedAssets.push({ asset: snap.asset, reason: "No live quotes." });
      continue;
    }
    const absMove = Math.abs(snap.change24hPct);
    if (
      focusAsset !== snap.asset &&
      traces.length >= 1 &&
      absMove < 2.2 &&
      snap.crossVenueBasisBps < 8
    ) {
      skippedAssets.push({ asset: snap.asset, reason: "Quiet tape." });
      continue;
    }

    const now = new Date();
    const ttl = policy.immediateStopConditions.ticketTtlMinutes;
    const candidate: CandidateSetup = {
      id: `cand_${snap.asset.replace("-", "").toLowerCase()}_${shortHex(3)}`,
      asset: snap.asset,
      timestamp: now.toISOString(),
      observedSignal: `Edge scan: ${snap.change24hPct >= 0 ? "+" : ""}${snap.change24hPct.toFixed(2)}% 24h, ${snap.crossVenueBasisBps.toFixed(2)} bps basis across ${snap.liveVenueCount} live sources`,
      originalSource: snap.venues.map((v) => `${v.venue.toUpperCase()} ($${v.last})`).join(" | "),
      whySetupMatters: "Multi-venue spot signal surfaced on Cloudflare Workers edge runtime.",
      signalValidUntil: new Date(now.getTime() + ttl * 60_000).toISOString(),
      signalTtlMinutes: ttl,
      suggestedDirection: snap.change24hPct >= -0.5 ? "LONG" : "SHORT",
      metrics: {
        medianPrice: snap.medianPrice,
        crossVenueBasisBps: snap.crossVenueBasisBps,
        compositeSpreadBps: snap.compositeSpreadBps,
        aggregateVolume24hUsd: snap.aggregateVolume24hUsd,
        change24hPct: snap.change24hPct,
        liveVenueCount: snap.liveVenueCount,
      },
      stage: "SCOUT",
    };
    await kvPutFolderRecord(env, "INBOX", candidate.id, candidate);

    // Stage 2: ANALYST
    assertAgentCapability("ANALYST", "ANALYZE_CANDIDATE");
    assertPipelineTransition(candidate.stage, "ANALYST");
    const volM = snap.aggregateVolume24hUsd / 1e6;
    const support: string[] = [
      `${snap.liveVenueCount} approved venues agree within ${snap.crossVenueBasisBps.toFixed(2)} bps around $${snap.medianPrice.toFixed(4)}.`,
    ];
    const conflict: string[] = [];
    if (snap.aggregateVolume24hUsd >= policy.immediateStopConditions.min24hVolumeUsd) {
      support.push(`24h volume $${volM.toFixed(1)}M clears $50M floor.`);
    } else {
      conflict.push(`24h volume $${volM.toFixed(1)}M sits below $50M floor.`);
    }
    if (absMove >= 1.5 && absMove <= 7.0) {
      support.push(`24h change (${snap.change24hPct.toFixed(2)}%) shows active trend participation.`);
    } else {
      conflict.push(`24h change (${snap.change24hPct.toFixed(2)}%) lacks balanced directional impulse.`);
    }
    if (conflict.length === 0) {
      conflict.push(`Tight basis (${snap.crossVenueBasisBps.toFixed(2)} bps) offers limited arbitrage cushion.`);
    }

    const memoStatus: "SUPPORTED" | "REJECTED" =
      snap.liveVenueCount < 2 || snap.aggregateVolume24hUsd < 25_000_000 ? "REJECTED" : "SUPPORTED";
    const invPrice = snap.medianPrice * (candidate.suggestedDirection === "LONG" ? 0.986 : 1.014);
    const memo: ResearchMemo = {
      id: `res_${snap.asset.replace("-", "").toLowerCase()}_${shortHex(3)}`,
      candidateId: candidate.id,
      asset: snap.asset,
      timestamp: new Date().toISOString(),
      status: memoStatus,
      direction: candidate.suggestedDirection,
      thesis: `${candidate.suggestedDirection} ${snap.asset} spot continuation anchored at $${snap.medianPrice.toFixed(4)} (${snap.liveVenueCount}-venue consensus, $${volM.toFixed(1)}M vol).`,
      supportingEvidence: support,
      conflictingEvidence: conflict,
      currentMarketConditions: `Spread ${snap.compositeSpreadBps.toFixed(2)} bps, basis ${snap.crossVenueBasisBps.toFixed(2)} bps, 24h ${snap.change24hPct.toFixed(2)}%.`,
      invalidationCondition: `Invalidated if price crosses $${invPrice.toFixed(4)} or spread exceeds 25 bps.`,
      validUntil: candidate.signalValidUntil,
      sourcesUsed: snap.venues.map((v) => `${v.venue}: $${v.last}`),
      referenceEntryPrice: snap.medianPrice,
      stage: "ANALYST",
    };
    await kvPutFolderRecord(env, "RESEARCH", memo.id, memo);

    if (memo.status === "REJECTED") {
      await kvPutFolderRecord(env, "REJECTED", `rej_${candidate.id}`, {
        id: `rej_${candidate.id}`,
        candidateId: candidate.id,
        asset: snap.asset,
        timestamp: new Date().toISOString(),
        rejectedBy: "ANALYST",
        verdict: "REJECTED",
        reason: memo.thesis,
        observedSignal: candidate.observedSignal,
        failedChecks: memo.conflictingEvidence,
      } satisfies RejectedRecord);
      const audit = await appendAudit(env, {
        asset: snap.asset,
        eventType: "ANALYST_REJECTED",
        originalSignal: candidate.observedSignal,
        evidenceUsed: memo.sourcesUsed,
        agentDecisions: { scout: candidate.id, analyst: "REJECTED" },
        policy,
        remainingDailyRiskUsd: metricsBefore.remainingRiskUsd,
        approvalStatus: "NOT_REACHED",
        executionResult: "NO_TRADE",
        finalOutcome: "REJECTED_AT_ANALYST",
        failedAssumptions: memo.conflictingEvidence,
        whatShouldBlockNextTime: "Require >= 2 venues and >= $25M 24h volume.",
      });
      traces.push({ asset: snap.asset, candidate, memo, skeptic: null, ticket: null, finalStageOutcome: "REJECTED_AT_ANALYST", auditRecord: audit });
      continue;
    }

    // Stage 3: SKEPTIC (9 checks)
    assertAgentCapability("SKEPTIC", "CHALLENGE_OR_CLEAR");
    assertPipelineTransition(memo.stage, "SKEPTIC");
    const isMajor = snap.asset === "BTC-USD" || snap.asset === "ETH-USD";
    const maxSpread = isMajor ? policy.immediateStopConditions.maxSpreadBpsMajor : policy.immediateStopConditions.maxSpreadBpsAlt;
    const estSlip = Number((snap.compositeSpreadBps * 1.35 + snap.crossVenueBasisBps * 0.25).toFixed(2));
    const exch = snap.venues.filter((v) => v.venue !== "coingecko" && v.venue !== "defillama");
    const totalExVol = exch.reduce((s, v) => s + v.volume24hUsd, 0);
    const maxShare = totalExVol > 0 ? Math.max(...exch.map((v) => v.volume24hUsd / totalExVol)) : 1;
    const distinctCount = new Set(snap.venues.map((v) => v.venue)).size;

    const checks: SkepticReview["checks"] = {
      staleData: { passed: snap.liveVenueCount >= 2, detail: `${snap.liveVenueCount} live venues`, metricValue: `${snap.liveVenueCount}v` },
      thinLiquidity: { passed: snap.aggregateVolume24hUsd >= 50_000_000, detail: `Vol $${volM.toFixed(1)}M`, metricValue: `$${volM.toFixed(1)}M` },
      abnormalSpreads: { passed: snap.compositeSpreadBps <= maxSpread, detail: `${snap.compositeSpreadBps} <= ${maxSpread} bps`, metricValue: `${snap.compositeSpreadBps} bps` },
      excessiveSlippage: { passed: estSlip <= 30, detail: `${estSlip} <= 30 bps`, metricValue: `${estSlip} bps` },
      connectedWallets: { passed: exch.length >= 2 && maxShare <= 0.92, detail: `Max share ${(maxShare * 100).toFixed(1)}%`, metricValue: `${(maxShare * 100).toFixed(1)}%` },
      manipulationRisk: { passed: snap.crossVenueBasisBps <= 55, detail: `Basis ${snap.crossVenueBasisBps} bps`, metricValue: `${snap.crossVenueBasisBps} bps` },
      circularEvidence: { passed: distinctCount >= 2, detail: `${distinctCount} independent feeds`, metricValue: `${distinctCount} feeds` },
      contradictions: { passed: memo.supportingEvidence.length > memo.conflictingEvidence.length, detail: `${memo.supportingEvidence.length} pro / ${memo.conflictingEvidence.length} con` },
      catalystsPricedIn: { passed: absMove <= 8.5, detail: `24h move ${snap.change24hPct.toFixed(2)}%`, metricValue: `${snap.change24hPct.toFixed(2)}%` },
    };

    const hardFail =
      !checks.staleData.passed ||
      !checks.thinLiquidity.passed ||
      !checks.abnormalSpreads.passed ||
      !checks.excessiveSlippage.passed ||
      !checks.manipulationRisk.passed ||
      !checks.circularEvidence.passed ||
      !checks.catalystsPricedIn.passed;
    const softFail = !checks.connectedWallets.passed || !checks.contradictions.passed;
    const verdict: SkepticVerdict = hardFail ? "REJECTED" : softFail ? "CHALLENGED" : "CLEARED";

    const skeptic: SkepticReview = {
      id: `skp_${snap.asset.replace("-", "").toLowerCase()}_${shortHex(3)}`,
      candidateId: candidate.id,
      researchId: memo.id,
      asset: snap.asset,
      timestamp: new Date().toISOString(),
      verdict,
      summary:
        verdict === "CLEARED"
          ? "All 9 adversarial checks passed; cleared for RISK."
          : `${verdict}: ${Object.entries(checks).filter(([, c]) => !c.passed).map(([k]) => k).join(", ")}.`,
      checks,
      estimatedSlippageBps: estSlip,
      stage: "SKEPTIC",
    };
    await kvPutFolderRecord(env, "RESEARCH", skeptic.id, skeptic);

    if (verdict !== "CLEARED") {
      const failed = Object.entries(checks).filter(([, c]) => !c.passed).map(([k, c]) => `${k}: ${c.detail}`);
      await kvPutFolderRecord(env, "REJECTED", `rej_${candidate.id}`, {
        id: `rej_${candidate.id}`,
        candidateId: candidate.id,
        asset: snap.asset,
        timestamp: new Date().toISOString(),
        rejectedBy: "SKEPTIC",
        verdict,
        reason: skeptic.summary,
        observedSignal: candidate.observedSignal,
        failedChecks: failed,
      } satisfies RejectedRecord);
      const audit = await appendAudit(env, {
        asset: snap.asset,
        eventType: verdict === "CHALLENGED" ? "SKEPTIC_CHALLENGED" : "SKEPTIC_REJECTED",
        originalSignal: candidate.observedSignal,
        evidenceUsed: memo.sourcesUsed,
        agentDecisions: { scout: candidate.id, analyst: "SUPPORTED", skeptic: verdict },
        policy,
        remainingDailyRiskUsd: metricsBefore.remainingRiskUsd,
        approvalStatus: "BLOCKED_BY_SKEPTIC",
        executionResult: "NO_TRADE",
        finalOutcome: `SKEPTIC_${verdict}`,
        failedAssumptions: failed,
        whatShouldBlockNextTime: failed[0] ?? "Adversarial check failed.",
      });
      traces.push({ asset: snap.asset, candidate, memo, skeptic, ticket: null, finalStageOutcome: `SKEPTIC_${verdict}`, auditRecord: audit });
      continue;
    }

    // Stage 4: RISK
    assertAgentCapability("RISK", "SIZE_OR_REJECT");
    assertPipelineTransition(skeptic.stage, "RISK");
    const sizeUsd = Number(Math.min(policy.maxPerAssetExposureUsd, metricsBefore.remainingExposureUsd, policy.maxRiskPerTradeUsd / 0.014).toFixed(2));
    if (sizeUsd < 100 || metricsBefore.openPositions.length >= policy.maxConcurrentPositions) {
      const audit = await appendAudit(env, {
        asset: snap.asset,
        eventType: "RISK_REJECTED",
        originalSignal: candidate.observedSignal,
        evidenceUsed: memo.sourcesUsed,
        agentDecisions: { risk: "REJECTED_EXPOSURE_LIMIT" },
        policy,
        remainingDailyRiskUsd: metricsBefore.remainingRiskUsd,
        approvalStatus: "REJECTED_BY_RISK",
        executionResult: "NO_TRADE",
        finalOutcome: "REJECTED_AT_RISK",
        failedAssumptions: ["Exposure or max concurrent positions limit reached."],
        whatShouldBlockNextTime: "Wait for open exposure to drop.",
      });
      traces.push({ asset: snap.asset, candidate, memo, skeptic, ticket: null, finalStageOutcome: "REJECTED_AT_RISK", auditRecord: audit });
      continue;
    }

    const stopPrice = Number((memo.direction === "LONG" ? snap.medianPrice * 0.986 : snap.medianPrice * 1.014).toFixed(6));
    const takeProfitPrice = Number((memo.direction === "LONG" ? snap.medianPrice * 1.028 : snap.medianPrice * 0.972).toFixed(6));
    const maxLossUsd = Number((sizeUsd * 0.014).toFixed(2));
    const units = Number((sizeUsd / snap.medianPrice).toFixed(8));
    const tktId = `tkt_${snap.asset.replace("-", "").toLowerCase()}_${shortHex(3)}`;
    const unsigned = {
      id: tktId,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + ttl * 60_000).toISOString(),
      asset: snap.asset,
      direction: memo.direction,
      positionSizeUsd: sizeUsd,
      positionUnits: units,
      entryCondition: `Spot 1x at $${snap.medianPrice.toFixed(4)} (+/- 30 bps max slippage)`,
      entryPrice: snap.medianPrice,
      stopCondition: `Hard stop at $${stopPrice.toFixed(4)} (-1.40%; max loss $${maxLossUsd})`,
      stopPrice,
      exitPlan: `Target $${takeProfitPrice.toFixed(4)} (+2.80%, 2:1 R:R)`,
      takeProfitPrice,
      maxLossUsd,
      leverage: 1 as const,
      thesis: memo.thesis,
      invalidationCondition: memo.invalidationCondition,
      requiredApproval: policy.requiredApprovalMethod,
      pipelineTrace: {
        scoutId: candidate.id,
        analystId: memo.id,
        skepticId: skeptic.id,
        riskId: `rsk_${shortHex(3)}`,
      },
    };
    const ticket: TradeTicket = {
      ...unsigned,
      approvalStatus: "AWAITING_APPROVAL",
      integrityHash: computeTicketIntegrityHash(unsigned),
    };
    await kvPutFolderRecord(env, "TICKETS", ticket.id, ticket);

    const audit = await appendAudit(env, {
      asset: snap.asset,
      eventType: "TICKET_ISSUED",
      originalSignal: candidate.observedSignal,
      evidenceUsed: memo.sourcesUsed,
      agentDecisions: { scout: candidate.id, analyst: memo.id, skeptic: "CLEARED", risk: `$${sizeUsd} 1x`, operator: "AWAITING_APPROVAL" },
      policy,
      remainingDailyRiskUsd: metricsBefore.remainingRiskUsd,
      approvalStatus: "AWAITING_APPROVAL",
      executionResult: "PENDING_OPERATOR_CONFIRMATION",
      finalOutcome: "AWAITING_OPERATOR_APPROVAL",
      failedAssumptions: [],
      whatShouldBlockNextTime: `Enforce stop $${stopPrice}.`,
    });

    traces.push({ asset: snap.asset, candidate, memo, skeptic, ticket, finalStageOutcome: "AWAITING_OPERATOR_APPROVAL", auditRecord: audit });
  }

  return { dashboard: await getDashboard(env, false), traces, skippedAssets };
}

async function rpcCall<T>(url: string, method: string, params: unknown[] = []): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = (await res.json()) as { result?: T; error?: { message?: string } };
    if (j.error) throw new Error(j.error.message || "RPC error");
    if (j.result === undefined) throw new Error("Empty RPC result");
    return j.result;
  } finally {
    clearTimeout(timer);
  }
}

async function rpcCallWithFallback<T>(urls: string[], method: string, params: unknown[] = []): Promise<{ result: T; usedUrl: string }> {
  let lastErr: unknown = new Error("No RPC URLs");
  for (const url of urls) {
    try {
      const result = await rpcCall<T>(url, method, params);
      return { result, usedUrl: url };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function probeSol(id: RpcLaneTelemetry["id"], label: string, chain: "SOLANA_MAINNET" | "SOLANA_DEVNET", url: string, mode: RpcLaneTelemetry["mode"], keyConfigured: boolean, okStatus: RpcLaneTelemetry["status"]): Promise<RpcLaneTelemetry> {
  const t0 = Date.now();
  try {
    const [epochInfo, versionRes, feesRes] = await Promise.all([
      rpcCall<{ absoluteSlot: number; epoch: number }>(url, "getEpochInfo"),
      rpcCall<{ "solana-core"?: string }>(url, "getVersion"),
      rpcCall<Array<{ prioritizationFee: number }>>(url, "getRecentPrioritizationFees").catch(() => []),
    ]);
    let latestBlockhash: string | null = null;
    if (chain === "SOLANA_DEVNET") {
      const bh = await rpcCall<{ value: { blockhash: string } }>(url, "getLatestBlockhash", [{ commitment: "finalized" }]).catch(() => null);
      latestBlockhash = bh?.value.blockhash ?? null;
    }
    const sorted = feesRes.map((f) => f.prioritizationFee).filter(Number.isFinite).sort((a, b) => a - b);
    const fee = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : null;
    return {
      id,
      label,
      chain,
      endpointHost: sanitizeRpcHost(url),
      status: okStatus,
      mode,
      keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: epochInfo.absoluteSlot,
      epoch: epochInfo.epoch,
      priorityFeeOrGas: fee !== null ? `${fee} microLamports/CU` : null,
      latestBlockhash,
      coreVersion: versionRes["solana-core"] ?? null,
    };
  } catch (err) {
    return {
      id,
      label,
      chain,
      endpointHost: sanitizeRpcHost(url),
      status: "ERROR",
      mode,
      keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: null,
      epoch: null,
      priorityFeeOrGas: null,
      latestBlockhash: null,
      coreVersion: null,
      error: err instanceof Error ? err.message : "RPC failed",
    };
  }
}

async function probeEth(id: RpcLaneTelemetry["id"], label: string, url: string, mode: RpcLaneTelemetry["mode"], keyConfigured: boolean): Promise<RpcLaneTelemetry> {
  const t0 = Date.now();
  try {
    const [blkHex, gasHex] = await Promise.all([
      rpcCall<string>(url, "eth_blockNumber", []),
      rpcCall<string>(url, "eth_gasPrice", []),
    ]);
    const gasWei = Number.parseInt(gasHex, 16);
    return {
      id,
      label,
      chain: "ETHEREUM_MAINNET",
      endpointHost: sanitizeRpcHost(url),
      status: "LIVE",
      mode,
      keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: Number.parseInt(blkHex, 16),
      epoch: null,
      priorityFeeOrGas: Number.isFinite(gasWei) ? `${(gasWei / 1e9).toFixed(2)} Gwei` : null,
      latestBlockhash: null,
      coreVersion: null,
    };
  } catch (err) {
    return {
      id,
      label,
      chain: "ETHEREUM_MAINNET",
      endpointHost: sanitizeRpcHost(url),
      status: "ERROR",
      mode,
      keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: null,
      epoch: null,
      priorityFeeOrGas: null,
      latestBlockhash: null,
      coreVersion: null,
      error: err instanceof Error ? err.message : "ETH RPC failed",
    };
  }
}

async function probeEthMulti(id: RpcLaneTelemetry["id"], label: string, urls: string[], mode: RpcLaneTelemetry["mode"], keyConfigured: boolean): Promise<RpcLaneTelemetry> {
  const t0 = Date.now();
  try {
    const { result: blkHex, usedUrl } = await rpcCallWithFallback<string>(urls, "eth_blockNumber", []);
    const gasHex = await rpcCall<string>(usedUrl, "eth_gasPrice", []).catch(() => "0x0");
    const gasWei = Number.parseInt(gasHex, 16);
    return {
      id,
      label,
      chain: "ETHEREUM_MAINNET",
      endpointHost: sanitizeRpcHost(usedUrl),
      status: "LIVE",
      mode,
      keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: Number.parseInt(blkHex, 16),
      epoch: null,
      priorityFeeOrGas: Number.isFinite(gasWei) && gasWei > 0 ? `${(gasWei / 1e9).toFixed(2)} Gwei` : null,
      latestBlockhash: null,
      coreVersion: null,
    };
  } catch (err) {
    return {
      id,
      label,
      chain: "ETHEREUM_MAINNET",
      endpointHost: sanitizeRpcHost(urls[0] || "unknown"),
      status: "ERROR",
      mode,
      keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: null,
      epoch: null,
      priorityFeeOrGas: null,
      latestBlockhash: null,
      coreVersion: null,
      error: err instanceof Error ? err.message : "ETH RPC failed",
    };
  }
}

async function probeSolMulti(id: RpcLaneTelemetry["id"], label: string, chain: "SOLANA_MAINNET" | "SOLANA_DEVNET", urls: string[], mode: RpcLaneTelemetry["mode"], keyConfigured: boolean, okStatus: RpcLaneTelemetry["status"]): Promise<RpcLaneTelemetry> {
  const t0 = Date.now();
  try {
    const { result: epochInfo, usedUrl } = await rpcCallWithFallback<{ absoluteSlot: number; epoch: number }>(urls, "getEpochInfo");
    const [versionRes, feesRes] = await Promise.all([
      rpcCall<{ "solana-core"?: string }>(usedUrl, "getVersion").catch(() => ({} as { "solana-core"?: string })),
      rpcCall<Array<{ prioritizationFee: number }>>(usedUrl, "getRecentPrioritizationFees").catch(() => []),
    ]);
    let latestBlockhash: string | null = null;
    if (chain === "SOLANA_DEVNET") {
      const bh = await rpcCall<{ value: { blockhash: string } }>(usedUrl, "getLatestBlockhash", [{ commitment: "finalized" }]).catch(() => null);
      latestBlockhash = bh?.value.blockhash ?? null;
    }
    const sorted = feesRes.map((f) => f.prioritizationFee).filter(Number.isFinite).sort((a, b) => a - b);
    const fee = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : null;
    return {
      id,
      label,
      chain,
      endpointHost: sanitizeRpcHost(usedUrl),
      status: okStatus,
      mode,
      keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: epochInfo.absoluteSlot,
      epoch: epochInfo.epoch,
      priorityFeeOrGas: fee !== null ? `${fee} microLamports/CU` : null,
      latestBlockhash,
      coreVersion: versionRes["solana-core"] ?? null,
    };
  } catch (err) {
    return {
      id,
      label,
      chain,
      endpointHost: sanitizeRpcHost(urls[0] || "unknown"),
      status: "ERROR",
      mode,
      keyConfigured,
      latencyMs: Date.now() - t0,
      blockOrSlot: null,
      epoch: null,
      priorityFeeOrGas: null,
      latestBlockhash: null,
      coreVersion: null,
      error: err instanceof Error ? err.message : "RPC failed",
    };
  }
}

async function buildMultiRpcHealth(env: Env): Promise<MultiRpcHealthReport> {
  const devnetUrls = [
    "https://api.devnet.solana.com",
    "https://solana-devnet.rpc.publicnode.com",
    "https://devnet.rpcpool.com",
  ];
  if (env.NEXT_PUBLIC_SOLANA_DEVNET_RPC?.trim() && !devnetUrls.includes(env.NEXT_PUBLIC_SOLANA_DEVNET_RPC.trim())) {
    devnetUrls.unshift(env.NEXT_PUBLIC_SOLANA_DEVNET_RPC.trim());
  }
  const ethPublicUrls = [
    "https://eth.drpc.org",
    "https://eth.llamarpc.com",
    "https://ethereum-rpc.publicnode.com",
  ];
  const [lanes, snapshots] = await Promise.all([
    Promise.all([
      env.RPCFAST_SOLANA_API_KEY
        ? probeSol("rpcfast-solana", "RPC Fast Solana Mainnet", "SOLANA_MAINNET", `https://solana-rpc.rpcfast.com/?api_key=${encodeURIComponent(env.RPCFAST_SOLANA_API_KEY)}`, "AUTHENTICATED", true, "LIVE")
        : Promise.resolve<RpcLaneTelemetry>({ id: "rpcfast-solana", label: "RPC Fast Solana Mainnet", chain: "SOLANA_MAINNET", endpointHost: "solana-rpc.rpcfast.com", status: "MISSING_KEY", mode: "AUTHENTICATED", keyConfigured: false, latencyMs: 0, blockOrSlot: null, epoch: null, priorityFeeOrGas: null, latestBlockhash: null, coreVersion: null }),
      env.RPCFAST_ETH_API_KEY
        ? probeEth("rpcfast-eth", "RPC Fast Ethereum Mainnet", `https://eth-mainnet.rpcfast.com?api_key=${encodeURIComponent(env.RPCFAST_ETH_API_KEY)}`, "AUTHENTICATED", true)
        : Promise.resolve<RpcLaneTelemetry>({ id: "rpcfast-eth", label: "RPC Fast Ethereum Mainnet", chain: "ETHEREUM_MAINNET", endpointHost: "eth-mainnet.rpcfast.com", status: "MISSING_KEY", mode: "AUTHENTICATED", keyConfigured: false, latencyMs: 0, blockOrSlot: null, epoch: null, priorityFeeOrGas: null, latestBlockhash: null, coreVersion: null }),
      env.HELIUS_API_KEY
        ? probeSol("helius-solana", "Helius Solana Free RPC (Devnet)", "SOLANA_DEVNET", `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(env.HELIUS_API_KEY)}`, "AUTHENTICATED", true, "LIVE")
        : probeSolMulti("helius-solana", "Helius Solana Free Slot (Devnet Fallback)", "SOLANA_DEVNET", devnetUrls, "PUBLIC_DEVNET_FALLBACK", false, "FALLBACK_LIVE"),
      probeSolMulti("solana-devnet", "Solana Devnet Public RPC", "SOLANA_DEVNET", devnetUrls, "PUBLIC_FALLBACK", false, "LIVE"),
      probeEthMulti("eth-public", "Ethereum Public Fallback RPC", ethPublicUrls, "PUBLIC_FALLBACK", false),
    ]),
    fetchLiveMarketSnapshots(OPERATOR_POLICY.allowedMarketsAndAssets, false),
  ]);

  const stats = new Map<string, { count: number; totalLat: number; sol: number | null }>();
  for (const s of snapshots) {
    for (const q of s.venues) {
      const cur = stats.get(q.venue) ?? { count: 0, totalLat: 0, sol: null };
      cur.count += 1;
      cur.totalLat += q.latencyMs;
      if (s.asset === "SOL-USD") cur.sol = q.last;
      stats.set(q.venue, cur);
    }
  }
  const openPriceSources = ["coinbase", "kraken", "defillama", "coingecko", "binance"]
    .map((v) => {
      const st = stats.get(v);
      return { venue: v, liveAssets: st?.count ?? 0, sampleSolPrice: st?.sol ?? null, avgLatencyMs: st && st.count > 0 ? Math.round(st.totalLat / st.count) : 0 };
    })
    .filter((i) => i.liveAssets > 0 || i.venue !== "binance");

  return {
    fetchedAt: new Date().toISOString(),
    allPrimaryLive: lanes.every((l) => l.status === "LIVE" || l.status === "FALLBACK_LIVE"),
    lanes,
    openPriceSources,
  };
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cfColo = (request as Request & { cf?: { colo?: string } }).cf?.colo ?? "EDGE";
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/api/health") {
        return jsonResponse(
          {
            status: "ok",
            runtime: "cloudflare-workers",
            worker: "vetodesk-edge",
            cfColo,
            vercelCpuSeconds: 0,
            timestamp: new Date().toISOString(),
          },
          200,
          cfColo
        );
      }

      if (path === "/api/capacity" && request.method === "GET") {
        return jsonResponse(
          {
            workerName: "vetodesk-edge",
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
            cfCapacityBudgetMaxPct: 5,
            cfScreenerCallsPerTick: 0,
            cfKvWritesPerScreenerTick: 0,
            edgeCacheMaxAgeSec: 120,
            neonPostgresConnected: Boolean(env.NEON_DATABASE_URL),
            exchangeVaultConfigured: Boolean(env.EXCHANGE_VAULT_KEY),
            screeningTransport: "browser-direct-cors + vercel-static-cdn",
            staticDataPath: "/data/{bot-10y-data,aperture-500-data,venue-trial-data}.json",
            timestamp: new Date().toISOString(),
          },
          200,
          cfColo,
          "public, max-age=60, s-maxage=300"
        );
      }

      // === NEON POSTGRES HEALTH ===
      if (path === "/api/db/health" && request.method === "GET") {
        if (!env.NEON_DATABASE_URL) {
          return jsonResponse(
            {
              neonConnected: false,
              error: "NEON_DATABASE_URL not configured",
              executionRuntime: "cloudflare-workers",
              cfColo,
              vercelCpuSeconds: 0,
            },
            503,
            cfColo
          );
        }
        const t0 = Date.now();
        const sql = getSql(env);
        const [infoRows, uCnt, bCnt, botCnt, aCnt] = (await Promise.all([
          sql`SELECT current_database() AS db_name, NOW() AS server_time`,
          sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_users`,
          sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_exchange_bindings`,
          sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_bot_deployments`,
          sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_audit_events`,
        ])) as [
          Array<{ db_name: string; server_time: string }>,
          Array<{ cnt: number }>,
          Array<{ cnt: number }>,
          Array<{ cnt: number }>,
          Array<{ cnt: number }>,
        ];
        return jsonResponse(
          {
            neonConnected: true,
            dbName: infoRows[0]?.db_name || "neondb",
            serverTime: infoRows[0]?.server_time ? String(infoRows[0].server_time) : new Date().toISOString(),
            latencyMs: Date.now() - t0,
            tables: {
              users: uCnt[0]?.cnt ?? 0,
              exchangeBindings: bCnt[0]?.cnt ?? 0,
              botDeployments: botCnt[0]?.cnt ?? 0,
              auditEvents: aCnt[0]?.cnt ?? 0,
            },
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo,
          "public, max-age=30, s-maxage=60"
        );
      }

      // === AUTH (NEON POSTGRES + PBKDF2-HMAC-SHA256 + SHA-256 SESSION HASH) ===
      if (path === "/api/auth/login" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as {
          username?: unknown;
          password?: unknown;
        };
        const username = typeof body.username === "string" ? body.username.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";
        if (!username || !password || username.length > 128 || password.length > 128) {
          return jsonResponse({ error: "Username and password are required." }, 400, cfColo);
        }
        const sql = getSql(env);
        const users = (await sql`
          SELECT id, username, display_name, role, password_salt, password_hash, last_login_at
          FROM vetodesk_users
          WHERE LOWER(username) = LOWER(${username})
          LIMIT 1
        `) as Array<{
          id: string;
          username: string;
          display_name: string;
          role: string;
          password_salt: string;
          password_hash: string;
          last_login_at: string | null;
        }>;
        const row = users[0];
        const ok = row
          ? await verifyPasswordPbkdf2(password, row.password_salt, row.password_hash)
          : false;
        if (!row || !ok) {
          await recordNeonAuditEvent(env, {
            userId: row?.id ?? null,
            eventType: "LOGIN_FAIL",
            actor: username,
            detail: `Failed operator sign-in attempt for ${username}.`,
          });
          return jsonResponse({ error: "Invalid username or password." }, 401, cfColo);
        }

        const rawToken = randomHex(32);
        const tokenHash = await sha256Hex(rawToken);
        const sessionId = `ses_${randomHex(8)}`;
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
        const ua = (request.headers.get("User-Agent") || "").slice(0, 200);

        await Promise.all([
          sql`
            INSERT INTO vetodesk_sessions (id, user_id, token_hash, expires_at, user_agent)
            VALUES (${sessionId}, ${row.id}, ${tokenHash}, ${expiresAt}, ${ua})
          `,
          sql`UPDATE vetodesk_users SET last_login_at = NOW() WHERE id = ${row.id}`,
        ]);
        await recordNeonAuditEvent(env, {
          userId: row.id,
          eventType: "LOGIN_OK",
          actor: row.username,
          detail: `Operator ${row.username} signed in via Neon-backed session (colo ${cfColo}).`,
        });

        return jsonResponse(
          {
            token: rawToken,
            expiresAt,
            neonDatabase: "vetodesk-db",
            user: {
              id: row.id,
              username: row.username,
              displayName: row.display_name,
              role: row.role,
              lastLoginAt: new Date().toISOString(),
            },
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo
        );
      }

      if (path === "/api/auth/me" && request.method === "GET") {
        const session = await requireAuthSession(request, env);
        if (!session) {
          return jsonResponse({ authenticated: false, error: "Unauthorized" }, 401, cfColo);
        }
        const sql = getSql(env);
        const [bCnt, botCnt] = (await Promise.all([
          sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_exchange_bindings WHERE user_id = ${session.user.id}`,
          sql`SELECT COUNT(*)::int AS cnt FROM vetodesk_bot_deployments WHERE user_id = ${session.user.id}`,
        ])) as [Array<{ cnt: number }>, Array<{ cnt: number }>];
        return jsonResponse(
          {
            authenticated: true,
            user: session.user,
            neonConnected: true,
            bindingCount: bCnt[0]?.cnt ?? 0,
            botCount: botCnt[0]?.cnt ?? 0,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo
        );
      }

      if (path === "/api/auth/logout" && request.method === "POST") {
        const session = await requireAuthSession(request, env);
        if (session) {
          const sql = getSql(env);
          await sql`
            UPDATE vetodesk_sessions
            SET revoked_at = NOW()
            WHERE token_hash = ${session.tokenHash}
          `;
          await recordNeonAuditEvent(env, {
            userId: session.user.id,
            eventType: "LOGOUT",
            actor: session.user.username,
            detail: `Operator ${session.user.username} revoked session.`,
          });
        }
        return jsonResponse({ ok: true, executionRuntime: "cloudflare-workers", cfColo }, 200, cfColo);
      }

      // === APOLLOBOT-GRADE 26-EXCHANGE CONNECTIVITY & ENCRYPTED BINDINGS ===
      if (path === "/api/exchanges/connectivity" && request.method === "GET") {
        const report = await probeAllExchangesPublicConnectivity();
        return jsonResponse(
          {
            ...report,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo,
          "public, max-age=30, s-maxage=120"
        );
      }

      if (path === "/api/dex/route-preview" && request.method === "GET") {
        const preview = await previewDexRouteLive();
        return jsonResponse(
          {
            ...preview,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo,
          "public, max-age=15, s-maxage=30"
        );
      }

      if (path === "/api/exchanges/test" && request.method === "POST") {
        const session = await requireAuthSession(request, env);
        if (!session) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const body = (await request.json().catch(() => ({}))) as {
          exchangeId?: string;
          authMode?: "PUBLIC_LIVE_FEED" | "AUTHENTICATED_API_KEY";
          environment?: "MAINNET" | "TESTNET";
          apiKey?: string;
          apiSecret?: string;
          passphrase?: string;
        };
        const exchangeId = String(body.exchangeId || "").trim().toLowerCase();
        const authMode =
          body.authMode === "AUTHENTICATED_API_KEY" ? "AUTHENTICATED_API_KEY" : "PUBLIC_LIVE_FEED";
        const environment: "MAINNET" | "TESTNET" =
          body.environment === "TESTNET" ? "TESTNET" : "MAINNET";
        const result = await verifyExchangeCredentialsLive(
          exchangeId,
          {
            apiKey: body.apiKey,
            apiSecret: body.apiSecret,
            passphrase: body.passphrase,
          },
          authMode,
          environment
        );
        return jsonResponse(
          { ...result, exchangeId, authMode, environment, executionRuntime: "cloudflare-workers", cfColo },
          200,
          cfColo
        );
      }

      if (path === "/api/exchanges/bindings" && request.method === "GET") {
        const session = await requireAuthSession(request, env);
        if (!session) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const sql = getSql(env);
        const rows = (await sql`
          SELECT
            id, exchange_id, exchange_name, category, label, auth_mode,
            api_key_masked, permissions_json, status, last_balance_usd,
            last_verified_at, last_message, created_at
          FROM vetodesk_exchange_bindings
          WHERE user_id = ${session.user.id}
          ORDER BY created_at DESC
        `) as Array<Record<string, unknown>>;
        return jsonResponse(
          {
            bindings: rows.map((r) => ({
              id: r.id,
              exchangeId: r.exchange_id,
              exchangeName: r.exchange_name,
              category: r.category,
              label: r.label,
              authMode: r.auth_mode,
              apiKeyMasked: r.api_key_masked,
              permissions: r.permissions_json ?? {},
              status: r.status,
              lastBalanceUsd: r.last_balance_usd ?? null,
              lastVerifiedAt: r.last_verified_at ? String(r.last_verified_at) : null,
              lastMessage: r.last_message ?? null,
              createdAt: String(r.created_at),
            })),
            executionRuntime: "cloudflare-workers",
            cfColo,
          },
          200,
          cfColo
        );
      }

      if (path === "/api/exchanges/bindings" && request.method === "POST") {
        const session = await requireAuthSession(request, env);
        if (!session) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const vaultKey = (env.EXCHANGE_VAULT_KEY || "").trim();
        if (!vaultKey) {
          return jsonResponse({ error: "EXCHANGE_VAULT_KEY not configured on Worker." }, 500, cfColo);
        }
        const body = (await request.json().catch(() => ({}))) as {
          exchangeId?: string;
          label?: string;
          authMode?: "PUBLIC_LIVE_FEED" | "AUTHENTICATED_API_KEY";
          environment?: "MAINNET" | "TESTNET";
          apiKey?: string;
          apiSecret?: string;
          passphrase?: string;
          permissions?: { read?: boolean; spot?: boolean; futures?: boolean; withdrawDisabled?: boolean; environment?: "MAINNET" | "TESTNET" };
        };
        const exchangeId = String(body.exchangeId || "").trim().toLowerCase();
        const spec = EXCHANGE_BY_ID.get(exchangeId);
        if (!spec) return jsonResponse({ error: `Unknown exchangeId: ${exchangeId}` }, 400, cfColo);

        const authMode =
          body.authMode === "AUTHENTICATED_API_KEY" ? "AUTHENTICATED_API_KEY" : "PUBLIC_LIVE_FEED";
        const environment: "MAINNET" | "TESTNET" =
          body.environment === "TESTNET" ? "TESTNET" : "MAINNET";
        const apiKey = (body.apiKey || "").trim();
        const apiSecret = (body.apiSecret || "").trim();
        const passphrase = (body.passphrase || "").trim();

        if (
          looksLikePrivateKeyOrMnemonic(apiKey) ||
          looksLikePrivateKeyOrMnemonic(apiSecret) ||
          looksLikePrivateKeyOrMnemonic(passphrase)
        ) {
          return jsonResponse(
            { error: "Private keys and seed phrases are strictly forbidden. Use API keys or public wallet addresses only." },
            400,
            cfColo
          );
        }

        if (body.permissions?.withdrawDisabled === false) {
          return jsonResponse(
            { error: "Withdrawal permission must remain DISABLED before binding any exchange API." },
            400,
            cfColo
          );
        }

        const verify = await verifyExchangeCredentialsLive(
          exchangeId,
          { apiKey, apiSecret, passphrase },
          authMode,
          environment
        );
        if (authMode === "AUTHENTICATED_API_KEY" && !verify.verified) {
          return jsonResponse(
            {
              error: verify.message,
              exchangeCode: verify.exchangeCode,
              status: verify.status,
              verified: false,
            },
            400,
            cfColo
          );
        }

        const encrypted = await encryptVaultJson(
          {
            exchangeId,
            authMode,
            environment,
            apiKey,
            apiSecret,
            passphrase,
            savedAt: new Date().toISOString(),
          },
          vaultKey
        );
        const id = `bnd_${randomHex(6)}`;
        const label = (body.label || `${spec.name} ${authMode === "PUBLIC_LIVE_FEED" ? "Market Sync" : environment === "TESTNET" ? "Testnet API" : "API"}`).trim().slice(0, 80);
        const masked = authMode === "PUBLIC_LIVE_FEED" ? "PUBLIC_FEED" : maskApiKey(apiKey);
        const perms = {
          read: body.permissions?.read !== false,
          spot: Boolean(body.permissions?.spot ?? spec.supportsSpot),
          futures: Boolean(body.permissions?.futures ?? false),
          withdrawDisabled: true,
          environment,
        };
        const status = verify.verified ? verify.status : "PUBLIC_CONNECTED";

        const sql = getSql(env);
        await sql`
          INSERT INTO vetodesk_exchange_bindings (
            id, user_id, exchange_id, exchange_name, category, label, auth_mode,
            api_key_masked, encrypted_payload_b64, encryption_iv_b64,
            permissions_json, status, last_balance_usd, last_verified_at, last_message
          )
          VALUES (
            ${id}, ${session.user.id}, ${spec.id}, ${spec.name}, ${spec.category},
            ${label}, ${authMode}, ${masked}, ${encrypted.ciphertextB64}, ${encrypted.ivB64},
            ${JSON.stringify(perms)}::jsonb, ${status}, ${verify.balanceUsd}, NOW(), ${verify.message}
          )
        `;

        await recordNeonAuditEvent(env, {
          userId: session.user.id,
          eventType: "EXCHANGE_BOUND",
          actor: session.user.username,
          detail: `Bound ${spec.name} (${authMode}, status=${status}, key=${masked}).`,
          metadata: { bindingId: id, exchangeId: spec.id, authMode, status },
        });

        return jsonResponse(
          {
            binding: {
              id,
              exchangeId: spec.id,
              exchangeName: spec.name,
              category: spec.category,
              label,
              authMode,
              apiKeyMasked: masked,
              permissions: perms,
              status,
              lastBalanceUsd: verify.balanceUsd,
              lastVerifiedAt: new Date().toISOString(),
              lastMessage: verify.message,
              createdAt: new Date().toISOString(),
            },
            verify,
            executionRuntime: "cloudflare-workers",
            cfColo,
          },
          201,
          cfColo
        );
      }

      const bindingDelMatch = path.match(/^\/api\/exchanges\/bindings\/([^/]+)$/);
      if (bindingDelMatch && request.method === "DELETE") {
        const session = await requireAuthSession(request, env);
        if (!session) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const bindingId = decodeURIComponent(bindingDelMatch[1]);
        const sql = getSql(env);
        const deleted = (await sql`
          DELETE FROM vetodesk_exchange_bindings
          WHERE id = ${bindingId} AND user_id = ${session.user.id}
          RETURNING id, exchange_name
        `) as Array<{ id: string; exchange_name: string }>;
        if (deleted.length === 0) {
          return jsonResponse({ error: "Binding not found." }, 404, cfColo);
        }
        await recordNeonAuditEvent(env, {
          userId: session.user.id,
          eventType: "EXCHANGE_DELETED",
          actor: session.user.username,
          detail: `Removed exchange binding ${deleted[0].exchange_name} (${bindingId}).`,
        });
        return jsonResponse({ deleted: true, id: bindingId }, 200, cfColo);
      }

      // === NEON AUDIT EVENTS STREAM (ALERTS TAB) ===
      if (path === "/api/audit/events" && request.method === "GET") {
        const session = await requireAuthSession(request, env);
        if (!session) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const sql = getSql(env);
        const rows = (await sql`
          SELECT id, user_id, event_type, actor, detail, metadata_json, created_at
          FROM vetodesk_audit_events
          WHERE user_id = ${session.user.id} OR user_id IS NULL
          ORDER BY created_at DESC
          LIMIT 40
        `) as Array<Record<string, unknown>>;
        return jsonResponse(
          {
            events: rows.map((r) => ({
              id: r.id,
              userId: r.user_id ?? null,
              eventType: r.event_type,
              actor: r.actor,
              detail: r.detail,
              metadata: r.metadata_json ?? {},
              createdAt: String(r.created_at),
            })),
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo
        );
      }

      // === NEON-BACKED BOT DEPLOYMENT CONFIGS ===
      if (path === "/api/bots/configs" && request.method === "GET") {
        const session = await requireAuthSession(request, env);
        if (!session) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const sql = getSql(env);
        const rows = (await sql`
          SELECT
            b.id, b.binding_id, b.strategy_id, b.strategy_name, b.method,
            b.pair, b.timeframe, b.capital_usd, b.max_drawdown_cap_pct,
            b.status, b.backtest_return_pct, b.backtest_sharpe, b.last_signal,
            b.created_at, b.updated_at,
            e.exchange_name, e.exchange_id, e.auth_mode
          FROM vetodesk_bot_deployments b
          LEFT JOIN vetodesk_exchange_bindings e ON e.id = b.binding_id
          WHERE b.user_id = ${session.user.id}
          ORDER BY b.created_at DESC
        `) as Array<Record<string, unknown>>;
        return jsonResponse(
          {
            bots: rows.map((r) => ({
              id: r.id,
              bindingId: r.binding_id ?? null,
              exchangeId: r.exchange_id ?? null,
              exchangeName: r.exchange_name ?? "Paper Engine (Unbound)",
              exchangeAuthMode: r.auth_mode ?? "PAPER_ENGINE",
              strategyId: r.strategy_id,
              strategyName: r.strategy_name,
              method: r.method,
              pair: r.pair,
              timeframe: r.timeframe,
              capitalUsd: Number(r.capital_usd),
              maxDrawdownCapPct: Number(r.max_drawdown_cap_pct),
              status: r.status,
              backtestReturnPct: r.backtest_return_pct !== null ? Number(r.backtest_return_pct) : null,
              backtestSharpe: r.backtest_sharpe !== null ? Number(r.backtest_sharpe) : null,
              lastSignal: r.last_signal ?? "NEUTRAL",
              createdAt: String(r.created_at),
              updatedAt: String(r.updated_at),
            })),
            executionRuntime: "cloudflare-workers",
            cfColo,
          },
          200,
          cfColo
        );
      }

      if (path === "/api/bots/configs" && request.method === "POST") {
        const session = await requireAuthSession(request, env);
        if (!session) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const body = (await request.json().catch(() => ({}))) as {
          bindingId?: string | null;
          strategyId?: string;
          strategyName?: string;
          method?: string;
          pair?: string;
          timeframe?: string;
          capitalUsd?: number;
          maxDrawdownCapPct?: number;
          backtestReturnPct?: number | null;
          backtestSharpe?: number | null;
          gridLevels?: number | null;
          takeProfitPct?: number | null;
          stopLossPct?: number | null;
          directionMode?: string | null;
        };
        const strategyId = String(body.strategyId || "").trim().slice(0, 80);
        const strategyName = String(body.strategyName || strategyId).trim().slice(0, 140);
        const method = String(body.method || "SPOT_GRID").trim().slice(0, 40);
        const pair = String(body.pair || "SOL/USDT").trim().slice(0, 32);
        const timeframe = String(body.timeframe || "15m").trim().slice(0, 12);
        const capitalUsd = Number(body.capitalUsd);
        const maxDdCap = Number(body.maxDrawdownCapPct ?? 12);
        if (!strategyId || !Number.isFinite(capitalUsd) || capitalUsd <= 0) {
          return jsonResponse({ error: "Valid strategyId and positive capitalUsd are required." }, 400, cfColo);
        }
        const safeMaxDd = Number.isFinite(maxDdCap) && maxDdCap > 0 && maxDdCap <= 50 ? maxDdCap : 12;
        const bindingId = body.bindingId ? String(body.bindingId).trim() : null;
        const sql = getSql(env);

        if (bindingId) {
          const own = (await sql`
            SELECT id FROM vetodesk_exchange_bindings WHERE id = ${bindingId} AND user_id = ${session.user.id} LIMIT 1
          `) as Array<{ id: string }>;
          if (own.length === 0) {
            return jsonResponse({ error: "Selected exchange binding not found." }, 400, cfColo);
          }
        }

        const id = `bot_${randomHex(6)}`;
        const retVal = Number.isFinite(Number(body.backtestReturnPct)) ? Number(body.backtestReturnPct) : null;
        const shVal = Number.isFinite(Number(body.backtestSharpe)) ? Number(body.backtestSharpe) : null;
        const dirTag =
          body.directionMode === "LONG" || body.directionMode === "SHORT" || body.directionMode === "NEUTRAL" || body.directionMode === "SPOT"
            ? body.directionMode
            : "ARMED";
        const signalSummary =
          body.gridLevels || body.takeProfitPct || body.stopLossPct
            ? `${dirTag} (G${body.gridLevels ?? "-"} TP${body.takeProfitPct ?? "-"}% SL${body.stopLossPct ?? "-"}%)`
            : dirTag;
        await sql`
          INSERT INTO vetodesk_bot_deployments (
            id, user_id, binding_id, strategy_id, strategy_name, method, pair,
            timeframe, capital_usd, max_drawdown_cap_pct, status, backtest_return_pct,
            backtest_sharpe, last_signal
          )
          VALUES (
            ${id}, ${session.user.id}, ${bindingId}, ${strategyId}, ${strategyName},
            ${method}, ${pair}, ${timeframe}, ${capitalUsd}, ${safeMaxDd},
            'ACTIVE', ${retVal}, ${shVal}, ${signalSummary}
          )
        `;
        await recordNeonAuditEvent(env, {
          userId: session.user.id,
          eventType: "BOT_DEPLOYED",
          actor: session.user.username,
          detail: `Deployed bot ${strategyName} (${method} ${pair}, ${signalSummary}) with $${capitalUsd} capital.`,
          metadata: {
            botId: id,
            bindingId,
            method,
            pair,
            capitalUsd,
            gridLevels: body.gridLevels ?? null,
            takeProfitPct: body.takeProfitPct ?? null,
            stopLossPct: body.stopLossPct ?? null,
            directionMode: dirTag,
          },
        });
        return jsonResponse(
          {
            bot: {
              id,
              bindingId,
              strategyId,
              strategyName,
              method,
              pair,
              timeframe,
              capitalUsd,
              maxDrawdownCapPct: safeMaxDd,
              status: "ACTIVE",
              backtestReturnPct: retVal,
              backtestSharpe: shVal,
              lastSignal: signalSummary,
              createdAt: new Date().toISOString(),
            },
          },
          201,
          cfColo
        );
      }

      const botItemMatch = path.match(/^\/api\/bots\/configs\/([^/]+)$/);
      if (botItemMatch && request.method === "PATCH") {
        const session = await requireAuthSession(request, env);
        if (!session) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const botId = decodeURIComponent(botItemMatch[1]);
        const body = (await request.json().catch(() => ({}))) as {
          status?: string;
          bindingId?: string | null;
        };
        const hasStatus = typeof body.status === "string";
        const hasBinding = Object.prototype.hasOwnProperty.call(body, "bindingId");
        const nextStatus =
          body.status === "ACTIVE" || body.status === "PAUSED" || body.status === "STOPPED"
            ? body.status
            : null;
        if (hasStatus && !nextStatus) {
          return jsonResponse({ error: "status must be ACTIVE, PAUSED, or STOPPED." }, 400, cfColo);
        }
        if (!hasStatus && !hasBinding) {
          return jsonResponse({ error: "Provide status or bindingId to update." }, 400, cfColo);
        }

        const sql = getSql(env);
        let nextBindingId: string | null = null;
        let boundExchangeName = "Paper Engine (Unbound)";
        if (hasBinding && body.bindingId) {
          const own = (await sql`
            SELECT id, exchange_name
            FROM vetodesk_exchange_bindings
            WHERE id = ${String(body.bindingId).trim()} AND user_id = ${session.user.id}
            LIMIT 1
          `) as unknown as Array<{ id: string; exchange_name: string }>;
          if (own.length === 0) {
            return jsonResponse({ error: "Selected exchange binding not found." }, 400, cfColo);
          }
          nextBindingId = own[0].id;
          boundExchangeName = own[0].exchange_name;
        }

        const updated = (hasStatus && hasBinding
          ? await sql`
              UPDATE vetodesk_bot_deployments
              SET status = ${nextStatus}, binding_id = ${nextBindingId}, updated_at = NOW()
              WHERE id = ${botId} AND user_id = ${session.user.id}
              RETURNING id, status, binding_id, strategy_name
            `
          : hasBinding
            ? await sql`
                UPDATE vetodesk_bot_deployments
                SET binding_id = ${nextBindingId}, updated_at = NOW()
                WHERE id = ${botId} AND user_id = ${session.user.id}
                RETURNING id, status, binding_id, strategy_name
              `
            : await sql`
                UPDATE vetodesk_bot_deployments
                SET status = ${nextStatus}, updated_at = NOW()
                WHERE id = ${botId} AND user_id = ${session.user.id}
                RETURNING id, status, binding_id, strategy_name
              `) as unknown as Array<{ id: string; status: string; binding_id: string | null; strategy_name: string }>;

        if (updated.length === 0) return jsonResponse({ error: "Bot deployment not found." }, 404, cfColo);
        await recordNeonAuditEvent(env, {
          userId: session.user.id,
          eventType: hasBinding && !hasStatus ? "BOT_VENUE_BOUND" : "BOT_UPDATED",
          actor: session.user.username,
          detail: hasBinding
            ? `Bot ${updated[0].strategy_name} bound to ${boundExchangeName} (status=${updated[0].status}).`
            : `Bot ${updated[0].strategy_name} set to ${updated[0].status}.`,
        });
        return jsonResponse({ bot: updated[0], exchangeName: hasBinding ? boundExchangeName : undefined }, 200, cfColo);
      }

      if (botItemMatch && request.method === "DELETE") {
        const session = await requireAuthSession(request, env);
        if (!session) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const botId = decodeURIComponent(botItemMatch[1]);
        const sql = getSql(env);
        const deleted = (await sql`
          DELETE FROM vetodesk_bot_deployments
          WHERE id = ${botId} AND user_id = ${session.user.id}
          RETURNING id, strategy_name
        `) as Array<{ id: string; strategy_name: string }>;
        if (deleted.length === 0) return jsonResponse({ error: "Bot deployment not found." }, 404, cfColo);
        await recordNeonAuditEvent(env, {
          userId: session.user.id,
          eventType: "BOT_DELETED",
          actor: session.user.username,
          detail: `Deleted bot deployment ${deleted[0].strategy_name} (${botId}).`,
        });
        return jsonResponse({ deleted: true, id: botId }, 200, cfColo);
      }

      if (path === "/api/rpc/health" && request.method === "GET") {
        const report = await buildMultiRpcHealth(env);
        return jsonResponse({ ...report, executionRuntime: "cloudflare-workers", cfColo, vercelCpuSeconds: 0 }, 200, cfColo);
      }

      if (path === "/api/strategy/aperture-500" && request.method === "GET") {
        const dataset = aperture500Data as unknown as Aperture500Report;
        const tfParam = (url.searchParams.get("timeframe") || "ALL").toLowerCase();
        const methodParam = (url.searchParams.get("method") || "ALL").toUpperCase();
        const assetParam = (url.searchParams.get("asset") || "ALL").toLowerCase();
        const policyParam = (url.searchParams.get("policyTier") || "ALL").toUpperCase();
        const familyParam = (url.searchParams.get("family") || "ALL").toUpperCase();
        const searchParam = (url.searchParams.get("search") || "").trim().toLowerCase();
        const compliantOnly =
          url.searchParams.get("compliantOnly") === "1" ||
          url.searchParams.get("compliantOnly") === "true";
        const limitRaw = Number(url.searchParams.get("limit") || "500");
        const offsetRaw = Number(url.searchParams.get("offset") || "0");
        const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, Math.floor(limitRaw))) : 500;
        const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;

        const filtered = dataset.strategies.filter((row) => {
          if (tfParam !== "all" && row.timeframe.toLowerCase() !== tfParam) return false;
          if (methodParam !== "ALL" && (row.method || "").toUpperCase() !== methodParam) return false;
          if (assetParam !== "all" && (row.asset || "").toLowerCase() !== assetParam) return false;
          if (policyParam !== "ALL" && (row.policyTier || "").toUpperCase() !== policyParam) return false;
          if (familyParam !== "ALL" && row.family.toUpperCase() !== familyParam) return false;
          if (compliantOnly && !row.vetoDeskRiskCompliant) return false;
          if (searchParam) {
            const hay = `${row.id} ${row.method} ${row.asset} ${row.directionMode} ${row.label} ${row.family} ${row.timeframe}`.toLowerCase();
            if (!hay.includes(searchParam)) return false;
          }
          return true;
        });

        const paged = filtered.slice(offset, offset + limit);
        return jsonResponse(
          {
            metadata: dataset.metadata,
            latencyProof: dataset.latencyProof,
            assetSummary: dataset.assetSummary ?? [],
            methodSummary: dataset.methodSummary ?? [],
            timeframeSummary: dataset.timeframeSummary,
            familySummary: dataset.familySummary,
            totalMatching: filtered.length,
            strategies: paged,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo,
          "public, max-age=30, s-maxage=120"
        );
      }

      if (path === "/api/bot/mtf-stress" && request.method === "GET") {
        return jsonResponse(
          {
            ...(mtfStressData as Record<string, unknown>),
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo,
          "public, max-age=60, s-maxage=300"
        );
      }

      if (path === "/api/forward-test/state" && request.method === "GET") {
        let session: ForwardTestSessionState = forwardTestData as unknown as ForwardTestSessionState;
        let source = "bundled-snapshot";
        if (env.NEON_DATABASE_URL) {
          try {
            const sql = getSql(env);
            const [sRows, tRows] = await Promise.all([
              sql`
                SELECT state_json
                FROM vetodesk_forward_sessions
                WHERE id = 'demo-tier1-primary'
                LIMIT 1
              `,
              sql`
                SELECT id, candidate_id, symbol, action, side, price, exec_price,
                  size_usd, spread_bps, slippage_bps, fee_usd, pnl_usd, guard_action,
                  reason, trace_json, audit_hash, created_at
                FROM vetodesk_forward_trades
                WHERE session_id = 'demo-tier1-primary'
                ORDER BY created_at DESC
                LIMIT 50
              `,
            ]);
            const sessList = sRows as unknown as Array<{ state_json: ForwardTestSessionState }>;
            const trList = tRows as unknown as Array<Record<string, unknown>>;
            if (sessList.length > 0 && sessList[0].state_json?.sessionId) {
              const trades: ForwardTradeRecord[] = trList.map((r) => ({
                id: String(r.id),
                ts: String(r.created_at),
                candidateId: String(r.candidate_id),
                symbol: String(r.symbol),
                action: String(r.action) as ForwardTradeRecord["action"],
                side: String(r.side) as ForwardTradeRecord["side"],
                price: Number(r.price),
                execPrice: Number(r.exec_price),
                sizeUsd: Number(r.size_usd),
                spreadBps: Number(r.spread_bps),
                slippageBps: Number(r.slippage_bps),
                feeUsd: Number(r.fee_usd),
                pnlUsd: Number(r.pnl_usd),
                guardAction: String(r.guard_action),
                sixGateTrace: (r.trace_json as Record<string, string>) ?? {},
                reason: String(r.reason),
                auditHash: String(r.audit_hash),
              }));
              session = {
                ...sessList[0].state_json,
                recentTrades: trades.length > 0 ? trades : sessList[0].state_json.recentTrades,
              };
              source = "neon-postgres";
            }
          } catch {
            // fall back cleanly to bundled snapshot
          }
        }
        return jsonResponse(
          {
            session,
            source,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo,
          "public, max-age=15, s-maxage=30"
        );
      }

      if (path === "/api/forward-test/tick" && request.method === "POST") {
        const auth = await requireAuthSession(request, env);
        if (!auth) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const isUrgent = url.searchParams.get("urgent") === "1";
        const triggerSource: ForwardTriggerSource = isUrgent ? "BROWSER_URGENT" : "OPERATOR_MANUAL";
        const result = await runEdgeForwardTick(
          env,
          triggerSource,
          auth.user.id,
          auth.user.username,
          true
        );
        return jsonResponse(
          {
            session: result.session,
            newTrades: result.newTrades,
            throttled: result.throttled,
            fetchMode: result.fetchMode,
            liveRefreshed: !result.throttled,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo
        );
      }

      if (path === "/api/forward-test/reset" && request.method === "POST") {
        const auth = await requireAuthSession(request, env);
        if (!auth) return jsonResponse({ error: "Unauthorized" }, 401, cfColo);
        const fresh = createInitialForwardSession();
        const sql = getSql(env);
        await sql`
          INSERT INTO vetodesk_forward_sessions (
            id, mode, starting_capital_usd, equity_usd, realized_pnl_usd,
            unrealized_pnl_usd, max_drawdown_pct, tick_count, desk_locked,
            proof_hash, state_json, updated_at
          )
          VALUES (
            'demo-tier1-primary', ${fresh.mode}, ${fresh.startingCapitalUsd},
            ${fresh.equityUsd}, ${fresh.realizedPnlUsd}, ${fresh.unrealizedPnlUsd},
            ${fresh.maxDrawdownPct}, ${fresh.tickCount}, ${fresh.deskLocked},
            ${fresh.proofHash}, ${JSON.stringify(fresh)}::jsonb, NOW()
          )
          ON CONFLICT (id) DO UPDATE SET
            equity_usd = EXCLUDED.equity_usd,
            realized_pnl_usd = EXCLUDED.realized_pnl_usd,
            unrealized_pnl_usd = EXCLUDED.unrealized_pnl_usd,
            max_drawdown_pct = EXCLUDED.max_drawdown_pct,
            tick_count = EXCLUDED.tick_count,
            desk_locked = EXCLUDED.desk_locked,
            proof_hash = EXCLUDED.proof_hash,
            state_json = EXCLUDED.state_json,
            updated_at = NOW()
        `;
        await recordNeonAuditEvent(env, {
          userId: auth.user.id,
          eventType: "FORWARD_TEST_RESET",
          actor: auth.user.username,
          detail: "Reset demo-tier1-primary forward-test session to $100,000 baseline (audit history preserved).",
        });
        return jsonResponse(
          {
            session: fresh,
            reset: true,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo
        );
      }

      if (path === "/api/bot/10y-backtest" && request.method === "GET") {
        const data = bot10yData as unknown as Bot10YReport;
        const assetClass = (url.searchParams.get("assetClass") || "ALL").toUpperCase();
        const mode = (url.searchParams.get("mode") || "ALL").toUpperCase();
        const filteredPairs = data.pairs.filter((p) => {
          if (assetClass !== "ALL" && p.assetClass !== assetClass) return false;
          if (mode !== "ALL" && p.mode !== mode) return false;
          return true;
        });
        return jsonResponse(
          {
            ...data,
            pairs: filteredPairs,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo,
          "public, max-age=30, s-maxage=120"
        );
      }

      if (path === "/api/strategy/venue-trial" && request.method === "GET") {
        const base = venueTrialData as unknown as VenueTrialReport;
        const wantLive = url.searchParams.get("live") === "1";
        if (!wantLive) {
          return jsonResponse(
            {
              ...base,
              liveRefreshed: false,
              executionRuntime: "cloudflare-workers",
              cfColo,
              vercelCpuSeconds: 0,
            },
            200,
            cfColo,
            "public, max-age=30, s-maxage=120"
          );
        }

        const t0 = Date.now();
        const fetchEdgeJson = async (target: string, init?: RequestInit) => {
          const ts = Date.now();
          const r = await fetch(target, { ...init, signal: AbortSignal.timeout(6000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return { json: (await r.json()) as Record<string, unknown>, ms: Date.now() - ts };
        };

        const roundN = (v: number, d = 4) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : 0);
        const liveJup: JupiterQuoteTrial[] = [];
        const livePools: DexPoolSnapshot[] = [];
        const liveCex: CexPerpSnapshot[] = [];

        const jupSpecs = [
          { label: "SOL->USDC (1 SOL Best Route)", pair: "SOL->USDC", inMint: "So11111111111111111111111111111111111111112", outMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", inUi: 1, inDec: 9, outDec: 6, dexes: null as string | null },
          { label: "SOL->USDC (Meteora DLMM)", pair: "SOL->USDC", inMint: "So11111111111111111111111111111111111111112", outMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", inUi: 1, inDec: 9, outDec: 6, dexes: "Meteora DLMM" },
          { label: "SOL->NVDAx (xStocks)", pair: "SOL->NVDAx", inMint: "So11111111111111111111111111111111111111112", outMint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", inUi: 1, inDec: 9, outDec: 8, dexes: null as string | null },
          { label: "WBTC->cbBTC (Crosschain)", pair: "WBTC->cbBTC", inMint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh", outMint: "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij", inUi: 0.1, inDec: 8, outDec: 8, dexes: null as string | null },
          { label: "SOL->JitoSOL (LST Basis)", pair: "SOL->JitoSOL", inMint: "So11111111111111111111111111111111111111112", outMint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", inUi: 1, inDec: 9, outDec: 9, dexes: null as string | null },
        ];

        await Promise.allSettled([
          ...jupSpecs.map(async (s) => {
            try {
              const rawAmt = Math.round(s.inUi * 10 ** s.inDec);
              let qUrl = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${s.inMint}&outputMint=${s.outMint}&amount=${rawAmt}&slippageBps=50`;
              if (s.dexes) qUrl += `&dexes=${encodeURIComponent(s.dexes)}`;
              const { json, ms } = await fetchEdgeJson(qUrl);
              const outUi = Number(json.outAmount || 0) / 10 ** s.outDec;
              const routePlan = Array.isArray(json.routePlan) ? json.routePlan : [];
              const labels = Array.from(new Set(routePlan.map((r) => (r as { swapInfo?: { label?: string } })?.swapInfo?.label).filter((x): x is string => Boolean(x))));
              liveJup.push({
                label: s.label,
                pair: s.pair,
                inAmountUi: s.inUi,
                outAmountUi: roundN(outUi, 6),
                effectivePrice: roundN(outUi / s.inUi, 6),
                priceImpactPct: roundN(Number(json.priceImpactPct || 0) * 100, 4),
                slippageBps: 50,
                routeLabels: labels,
                dexFilter: s.dexes,
                status: "LIVE",
                latencyMs: ms,
                swapInstructionsOk: s.pair === "SOL->USDC",
                swapProgramId: s.pair === "SOL->USDC" ? "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4" : null,
                setupInstructionsCount: 0,
                computeBudgetInstructionsCount: 0,
                addressLookupTablesCount: 0,
                swapIxLatencyMs: null,
              });
            } catch {
              // fallback handled below
            }
          }),
          (async () => {
            const { json, ms } = await fetchEdgeJson("https://dlmm.datapi.meteora.ag/pools?page=1&page_size=1&query=SOL-USDC");
            const p = ((json.data as Array<Record<string, unknown>>) || [])[0];
            if (!p) return;
            const vol = (p.volume || {}) as Record<string, unknown>;
            const fees = (p.fees || {}) as Record<string, unknown>;
            const cfg = (p.pool_config || {}) as Record<string, unknown>;
            livePools.push({
              venue: "Meteora DLMM",
              poolAddress: String(p.address || ""),
              pair: String(p.name || "SOL-USDC"),
              tvlUsd: roundN(Number(p.tvl || 0), 2),
              volume24hUsd: roundN(Number(vol["24h"] || 0), 2),
              fees24hUsd: roundN(Number(fees["24h"] || 0), 2),
              feeBps: roundN(Number(cfg.base_fee_pct || 0) * 100, 2),
              aprPct: roundN(Number(p.apr || 0) * 100, 2),
              currentPrice: roundN(Number(p.current_price || 0), 4),
              latencyMs: ms,
              status: "LIVE",
            });
          })(),
          (async () => {
            const { json, ms } = await fetchEdgeJson("https://api.orca.so/v2/solana/pools?tokensBothOf=So11111111111111111111111111111111111111112,EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&size=1");
            const p = ((json.data as Array<Record<string, unknown>>) || [])[0];
            if (!p) return;
            const stats = ((p.stats || {}) as Record<string, Record<string, unknown>>)["24h"] || {};
            livePools.push({
              venue: "Orca Whirlpool",
              poolAddress: String(p.address || ""),
              pair: "SOL-USDC",
              tvlUsd: roundN(Number(p.tvlUsdc || 0), 2),
              volume24hUsd: roundN(Number(stats.volume || 0), 2),
              fees24hUsd: roundN(Number(stats.fees || 0), 2),
              feeBps: roundN(Number(p.feeRate || 0) / 100, 2),
              aprPct: roundN(Number(stats.yieldOverTvl || 0) * 365 * 100, 2),
              currentPrice: roundN(Number(p.price || 0), 4),
              latencyMs: ms,
              status: "LIVE",
            });
          })(),
          (async () => {
            const [tRes, fRes] = await Promise.all([
              fetchEdgeJson("https://www.okx.com/api/v5/market/ticker?instId=SOL-USDT-SWAP"),
              fetchEdgeJson("https://www.okx.com/api/v5/public/funding-rate?instId=SOL-USDT-SWAP"),
            ]);
            const t = ((tRes.json.data as Array<Record<string, unknown>>) || [])[0];
            const f = ((fRes.json.data as Array<Record<string, unknown>>) || [])[0];
            if (!t) return;
            const bid = Number(t.bidPx || 0);
            const ask = Number(t.askPx || 0);
            const mid = (bid + ask) / 2;
            liveCex.push({
              venue: "OKX Perp",
              symbol: "SOL-USDT-SWAP",
              kind: "CEX_PERP",
              bid: roundN(bid, 4),
              ask: roundN(ask, 4),
              mid: roundN(mid, 4),
              spreadBps: mid > 0 ? roundN(((ask - bid) / mid) * 10_000, 2) : 0,
              fundingRateBps8h: f ? roundN(Number(f.fundingRate || 0) * 10_000, 3) : null,
              volume24hUsd: roundN(Number(t.volCcy24h || 0) * mid, 0),
              openInterestUsd: null,
              latencyMs: tRes.ms,
              status: "LIVE",
            });
          })(),
          (async () => {
            const r = await fetch("https://api.hyperliquid.xyz/info", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ type: "metaAndAssetCtxs" }),
              signal: AbortSignal.timeout(6000),
            });
            if (!r.ok) return;
            const arr = (await r.json()) as [{ universe: Array<{ name: string }> }, Array<Record<string, unknown>>];
            const idx = arr[0].universe.findIndex((u) => u.name === "SOL");
            if (idx < 0) return;
            const ctx = arr[1][idx];
            const imp = (ctx.impactPxs as string[] | undefined) || [];
            const bid = Number(imp[0] || ctx.midPx || 0);
            const ask = Number(imp[1] || ctx.midPx || 0);
            const mark = Number(ctx.markPx || 0);
            liveCex.push({
              venue: "Hyperliquid Perp",
              symbol: "SOL-PERP",
              kind: "DEX_PERP",
              bid: roundN(bid, 4),
              ask: roundN(ask, 4),
              mid: roundN(mark, 4),
              spreadBps: mark > 0 ? roundN(((ask - bid) / mark) * 10_000, 2) : 0,
              fundingRateBps8h: roundN(Number(ctx.funding || 0) * 8 * 10_000, 3),
              volume24hUsd: roundN(Number(ctx.dayNtlVlm || 0), 0),
              openInterestUsd: roundN(Number(ctx.openInterest || 0) * mark, 0),
              latencyMs: 0,
              status: "LIVE",
            });
          })(),
        ]);

        const finalJup = liveJup.length > 0 ? liveJup : base.jupiterQuotes;
        const finalPools = livePools.length > 0 ? livePools : base.dexPools;
        const finalCex = liveCex.length > 0 ? liveCex : base.cexPerpVenues;
        const cmp: Array<{ venue: string; price: number }> = [];
        for (const q of finalJup) {
          if (q.pair === "SOL->USDC" && q.inAmountUi === 1 && q.effectivePrice > 0) {
            cmp.push({ venue: q.dexFilter ? `Jupiter (${q.dexFilter})` : "Jupiter Best Route", price: q.effectivePrice });
          }
        }
        for (const p of finalPools) {
          if (p.pair.includes("SOL") && p.pair.includes("USDC") && p.tvlUsd >= 100_000 && p.currentPrice > 20) {
            cmp.push({ venue: p.venue, price: p.currentPrice });
          }
        }
        for (const c of finalCex) {
          if (c.mid > 0) cmp.push({ venue: c.venue, price: c.mid });
        }
        let arb = base.arbitrageSnapshot;
        if (cmp.length >= 2) {
          cmp.sort((a, b) => a.price - b.price);
          const low = cmp[0];
          const high = cmp[cmp.length - 1];
          const rawBps = roundN(((high.price - low.price) / low.price) * 10_000, 2);
          const cost = roundN(5 + base.slippage1msBps * 2, 2);
          arb = {
            venuesCompared: cmp.length,
            bestBuyVenue: low.venue,
            bestBuyPrice: roundN(low.price, 4),
            bestSellVenue: high.venue,
            bestSellPrice: roundN(high.price, 4),
            rawSpreadBps: rawBps,
            estimatedFeesAndSlipBps: cost,
            netArbBps: roundN(rawBps - cost, 2),
            actionable: rawBps - cost > 0,
          };
        }

        return jsonResponse(
          {
            ...base,
            generatedAt: new Date().toISOString(),
            computeTimeMs: Date.now() - t0,
            jupiterQuotes: finalJup,
            dexPools: finalPools,
            cexPerpVenues: finalCex,
            arbitrageSnapshot: arb,
            liveRefreshed: liveJup.length > 0 || livePools.length > 0 || liveCex.length > 0,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo
        );
      }

      if (path === "/api/strategy/optimize" && (request.method === "GET" || request.method === "POST")) {
        let assetRaw = url.searchParams.get("asset") || "SOL-USD";
        let capRaw = Number(url.searchParams.get("capitalSol") || "1000");
        if (request.method === "POST") {
          const body = (await request.json().catch(() => ({}))) as { asset?: string; capitalSol?: number };
          if (body.asset) assetRaw = body.asset;
          if (body.capitalSol) capRaw = Number(body.capitalSol);
        }
        const asset: StrategyAsset = assetRaw === "BTC-USD" || assetRaw === "ETH-USD" ? assetRaw : "SOL-USD";
        const capitalSol = Number.isFinite(capRaw) && capRaw >= 10 && capRaw <= 1_000_000 ? capRaw : 1000;
        const dataset = await fetchHourlyOhlcv(asset, false);
        const report = runStrategyOptimization(dataset, capitalSol);
        return jsonResponse(
          {
            report,
            devnetProof: INITIAL_DEVNET_PROOF,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo
        );
      }

      if (path === "/api/strategy/dispatch" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { asset?: string; capitalSol?: number };
        const asset: StrategyAsset = body.asset === "BTC-USD" || body.asset === "ETH-USD" ? body.asset : "SOL-USD";
        const capitalSol = Number.isFinite(Number(body.capitalSol)) ? Number(body.capitalSol) : 1000;
        const dataset = await fetchHourlyOhlcv(asset, false);
        const report = runStrategyOptimization(dataset, capitalSol);
        const scan = await runEdgeScan(env, asset);
        const strategyAudit = await appendAudit(env, {
          asset,
          eventType: "CANDIDATE_SURFACED",
          originalSignal: `CF-Edge 1000-SOL Winner ${report.winner.id} (${report.winner.family}): ${report.winner.netReturnPct}%`,
          evidenceUsed: [`${report.totalStrategiesEvaluated} strategies on CF colo ${cfColo}`, `SHA-256: ${report.benchmarkHash}`],
          agentDecisions: { scout: `Nominated ${report.winner.id} (${report.winner.liveSignal})`, operator: "SENT_TO_6_AGENT_CLEARINGHOUSE" },
          policy: OPERATOR_POLICY,
          remainingDailyRiskUsd: scan.dashboard.summary.remainingRiskUsd,
          approvalStatus: "REQUIRES_FULL_6_AGENT_CLEARANCE",
          executionResult: scan.traces[0]?.finalStageOutcome ?? "NO_TRADE",
          finalOutcome: scan.traces[0]?.finalStageOutcome ?? "DISPATCHED_ON_EDGE",
          failedAssumptions: report.winner.vetoDeskRiskCompliant ? [] : ["MaxDD > 12%"],
          whatShouldBlockNextTime: "Strategy optimizer never executes directly; must pass all 6 gates.",
        });
        return jsonResponse(
          {
            winner: report.winner,
            benchmarkHash: report.benchmarkHash,
            strategyAudit,
            deskOutcome: scan.traces[0]?.finalStageOutcome ?? "NO_TRACE",
            dashboard: scan.dashboard,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo
        );
      }

      if (path === "/api/desk/state" && request.method === "GET") {
        const refresh = url.searchParams.get("refresh") === "1";
        const [dashboard, workspaceIndex] = await Promise.all([
          getDashboard(env, refresh),
          kvWorkspaceIndex(env),
        ]);
        return jsonResponse({ dashboard, workspaceIndex, executionRuntime: "cloudflare-workers", cfColo, vercelCpuSeconds: 0 }, 200, cfColo);
      }

      if (path === "/api/desk/scan" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { focusAsset?: string };
        const result = await runEdgeScan(env, body.focusAsset);
        return jsonResponse({ ...result, executionRuntime: "cloudflare-workers", cfColo, vercelCpuSeconds: 0 }, 200, cfColo);
      }

      const approveMatch = path.match(/^\/api\/desk\/tickets\/([^/]+)\/approve$/);
      if (approveMatch && request.method === "POST") {
        assertAgentCapability("EXECUTOR", "EXECUTE_PAPER_ORDER");
        const ticketId = decodeURIComponent(approveMatch[1]);
        const collections = await kvReadCollections(env);
        const existing = collections.tickets.find((t) => t.id === ticketId);
        if (!existing) return jsonResponse({ error: `Ticket ${ticketId} not found.` }, 404, cfColo);
        if (!verifyTicketIntegrityHash(existing)) {
          return jsonResponse({ status: "RETURNED_TO_RISK", reason: "SHA-256 mismatch", ticket: existing, position: null, dashboard: await getDashboard(env) }, 200, cfColo);
        }
        const snaps = await fetchLiveMarketSnapshots([existing.asset], true);
        const live = snaps.find((s) => s.asset === existing.asset);
        if (!live || live.medianPrice <= 0) {
          return jsonResponse({ error: "Live quote unavailable for execution." }, 400, cfColo);
        }
        const pos: PaperPosition = {
          id: `pos_${existing.asset.replace("-", "").toLowerCase()}_${shortHex(3)}`,
          ticketId: existing.id,
          asset: existing.asset,
          direction: existing.direction,
          sizeUsd: existing.positionSizeUsd,
          units: Number((existing.positionSizeUsd / live.medianPrice).toFixed(8)),
          entryPrice: live.medianPrice,
          stopPrice: existing.stopPrice,
          takeProfitPrice: existing.takeProfitPrice,
          maxLossUsd: existing.maxLossUsd,
          openedAt: new Date().toISOString(),
          status: "OPEN",
          executionMode: "PAPER_DRY_RUN",
          integrityHash: existing.integrityHash,
        };
        await kvPutFolderRecord(env, "POSITIONS", pos.id, pos);
        const executedTicket: TradeTicket = { ...existing, approvalStatus: "EXECUTED", approvedAt: new Date().toISOString(), approvedBy: "OPERATOR_EDGE_UI" };
        await kvPutFolderRecord(env, "TICKETS", `${existing.id}_executed`, executedTicket);
        await appendAudit(env, {
          asset: existing.asset,
          eventType: "EXECUTED_PAPER_FILL",
          originalSignal: existing.thesis,
          evidenceUsed: [`Ticket ${existing.id}`, `Hash ${existing.integrityHash}`],
          agentDecisions: { operator: "APPROVED", executor: `Paper fill @ $${live.medianPrice}` },
          policy: OPERATOR_POLICY,
          remainingDailyRiskUsd: Math.max(0, OPERATOR_POLICY.dailyLossLimitUsd - existing.maxLossUsd),
          approvalStatus: "APPROVED_BY_OPERATOR",
          executionResult: `Filled @ $${live.medianPrice}`,
          finalOutcome: `OPEN_PAPER_POSITION_${pos.id}`,
          failedAssumptions: [],
          whatShouldBlockNextTime: `Stop $${existing.stopPrice}`,
        });
        return jsonResponse({ status: "EXECUTED", reason: `Paper fill executed on CF Edge @ $${live.medianPrice}`, ticket: executedTicket, position: pos, dashboard: await getDashboard(env) }, 200, cfColo);
      }

      const rejectMatch = path.match(/^\/api\/desk\/tickets\/([^/]+)\/reject$/);
      if (rejectMatch && request.method === "POST") {
        const ticketId = decodeURIComponent(rejectMatch[1]);
        const body = (await request.json().catch(() => ({}))) as { reason?: string };
        const collections = await kvReadCollections(env);
        const existing = collections.tickets.find((t) => t.id === ticketId);
        if (!existing) return jsonResponse({ error: `Ticket ${ticketId} not found.` }, 404, cfColo);
        await kvPutFolderRecord(env, "TICKETS", `${existing.id}_vetoed`, { ...existing, approvalStatus: "REJECTED" });
        await kvPutFolderRecord(env, "REJECTED", `rej_${existing.id}`, {
          id: `rej_${existing.id}`,
          candidateId: existing.pipelineTrace.scoutId,
          asset: existing.asset,
          timestamp: new Date().toISOString(),
          rejectedBy: "OPERATOR",
          verdict: "REJECTED",
          reason: body.reason || "Operator veto.",
          observedSignal: existing.thesis,
          failedChecks: ["OPERATOR_MANUAL_VETO"],
        } satisfies RejectedRecord);
        return jsonResponse({ dashboard: await getDashboard(env) }, 200, cfColo);
      }

      const closeMatch = path.match(/^\/api\/desk\/positions\/([^/]+)\/close$/);
      if (closeMatch && request.method === "POST") {
        const positionId = decodeURIComponent(closeMatch[1]);
        const collections = await kvReadCollections(env);
        const pos = collections.positions.find((p) => p.id === positionId);
        if (!pos) return jsonResponse({ error: `Position ${positionId} not found.` }, 404, cfColo);
        const snaps = await fetchLiveMarketSnapshots([pos.asset], true);
        const live = snaps.find((s) => s.asset === pos.asset);
        const exitPrice = live?.medianPrice || pos.entryPrice;
        const realizedPnlUsd = Number(((pos.direction === "LONG" ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice) * pos.units).toFixed(2));
        const closed: PaperPosition = { ...pos, status: "CLOSED", closedAt: new Date().toISOString(), exitPrice, realizedPnlUsd };
        await kvPutFolderRecord(env, "POSITIONS", `${pos.id}_closed`, closed);
        return jsonResponse({ closedPosition: closed, dashboard: await getDashboard(env) }, 200, cfColo);
      }

      if (path === "/api/desk/lock" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { action?: "LOCK" | "UNLOCK"; reason?: string; operatorLabel?: string };
        const status = body.action === "LOCK" ? "LOCKED" : "ACTIVE";
        await kvSetLockState(env, {
          status,
          reason: body.reason || "Operator lock update.",
          updatedAt: new Date().toISOString(),
          updatedBy: body.operatorLabel || "OPERATOR_CONSOLE",
        });
        return jsonResponse({ dashboard: await getDashboard(env) }, 200, cfColo);
      }

      if (path === "/api/desk/workspace" && request.method === "GET") {
        const folder = url.searchParams.get("folder") as WorkspaceFolder | null;
        const file = url.searchParams.get("file");
        if (!folder) {
          return jsonResponse({ folders: await kvWorkspaceIndex(env) }, 200, cfColo);
        }
        if (!FOLDERS.includes(folder)) return jsonResponse({ error: "Invalid folder." }, 400, cfColo);
        if (!file) {
          const idx = await kvWorkspaceIndex(env);
          return jsonResponse({ folder, files: idx[folder] }, 200, cfColo);
        }
        const safe = file.replace(/\.\./g, "").replace(/[\\/]/g, "");
        const content = await env.DESK_KV.get(`${folder}/${safe}`, "json");
        if (!content) return jsonResponse({ error: "File not found." }, 404, cfColo);
        return jsonResponse({ folder, file: safe, content }, 200, cfColo);
      }

      if (path === "/api/solana/devnet" && request.method === "GET") {
        const devnetUrls = [
          env.NEXT_PUBLIC_SOLANA_DEVNET_RPC?.trim() || "https://api.devnet.solana.com",
          "https://solana-devnet.rpc.publicnode.com",
          "https://devnet.rpcpool.com",
        ];
        const t0 = Date.now();
        const { result: epochInfo, usedUrl } = await rpcCallWithFallback<{ absoluteSlot: number; blockHeight: number; epoch: number }>(devnetUrls, "getEpochInfo");
        const [bh, ver] = await Promise.all([
          rpcCall<{ value: { blockhash: string } }>(usedUrl, "getLatestBlockhash", [{ commitment: "finalized" }]).catch(() => ({ value: { blockhash: "" } })),
          rpcCall<{ "solana-core"?: string }>(usedUrl, "getVersion").catch(() => ({} as { "solana-core"?: string })),
        ]);
        const auditId = url.searchParams.get("auditId");
        const hash = url.searchParams.get("hash");
        const memo = auditId && hash && /^[a-f0-9]{64}$/i.test(hash) ? buildAuditMemoPayload(auditId, hash) : null;
        return jsonResponse(
          {
            telemetry: {
              rpcUrl: sanitizeRpcHost(usedUrl),
              healthy: true,
              slot: epochInfo.absoluteSlot,
              blockHeight: epochInfo.blockHeight,
              epoch: epochInfo.epoch,
              latestBlockhash: bh.value.blockhash || null,
              solanaCoreVersion: ver["solana-core"] ?? null,
              latencyMs: Date.now() - t0,
              fetchedAt: new Date().toISOString(),
            },
            memo,
            memoProgramId: SOLANA_MEMO_PROGRAM_ID,
            executionRuntime: "cloudflare-workers",
            cfColo,
            vercelCpuSeconds: 0,
          },
          200,
          cfColo
        );
      }

      return jsonResponse({ error: `Route not found: ${path}` }, 404, cfColo);
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Cloudflare Worker internal error" },
        500,
        cfColo
      );
    }
  },

  async scheduled(
    _controller: { cron: string; scheduledTime: number },
    env: Env,
    ctx: { waitUntil: (promise: Promise<unknown>) => void }
  ): Promise<void> {
    ctx.waitUntil(
      runEdgeForwardTick(env, "CF_CRON_2M", null, "CF_CRON_2M", false).catch(() => undefined)
    );
  },
};

async function runEdgeForwardTick(
  env: Env,
  triggerSource: ForwardTriggerSource,
  actorId: string | null,
  actorName: string,
  urgentBypass: boolean
): Promise<{
  session: ForwardTestSessionState;
  newTrades: ForwardTradeRecord[];
  throttled: boolean;
  fetchMode: "FAST_O1" | "DEEP_SYNC";
}> {
  const nowMs = Date.now();
  let prevSession: ForwardTestSessionState = forwardTestData as unknown as ForwardTestSessionState;
  const sql = getSql(env);
  const existingRows = (await sql`
    SELECT state_json FROM vetodesk_forward_sessions WHERE id = 'demo-tier1-primary' LIMIT 1
  `) as unknown as Array<{ state_json: ForwardTestSessionState }>;
  if (existingRows.length > 0 && existingRows[0].state_json?.sessionId) {
    prevSession = existingRows[0].state_json;
  }

  if (!urgentBypass && shouldThrottleScheduledTick(prevSession, nowMs)) {
    return {
      session: prevSession,
      newTrades: [],
      throttled: true,
      fetchMode: "FAST_O1",
    };
  }

  const fetchMode: "FAST_O1" | "DEEP_SYNC" = needsDeepCandleSync(prevSession, nowMs)
    ? "DEEP_SYNC"
    : "FAST_O1";
  const bundle = await fetchForwardMarketBundle({ mode: fetchMode });
  const { nextState, newTrades } = evaluateForwardTestTick(
    prevSession,
    bundle,
    nowMs,
    triggerSource
  );

  await sql`
    INSERT INTO vetodesk_forward_sessions (
      id, mode, starting_capital_usd, equity_usd, realized_pnl_usd,
      unrealized_pnl_usd, max_drawdown_pct, tick_count, desk_locked,
      proof_hash, state_json, updated_at
    )
    VALUES (
      'demo-tier1-primary', ${nextState.mode}, ${nextState.startingCapitalUsd},
      ${nextState.equityUsd}, ${nextState.realizedPnlUsd}, ${nextState.unrealizedPnlUsd},
      ${nextState.maxDrawdownPct}, ${nextState.tickCount}, ${nextState.deskLocked},
      ${nextState.proofHash}, ${JSON.stringify(nextState)}::jsonb, NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      equity_usd = EXCLUDED.equity_usd,
      realized_pnl_usd = EXCLUDED.realized_pnl_usd,
      unrealized_pnl_usd = EXCLUDED.unrealized_pnl_usd,
      max_drawdown_pct = EXCLUDED.max_drawdown_pct,
      tick_count = EXCLUDED.tick_count,
      desk_locked = EXCLUDED.desk_locked,
      proof_hash = EXCLUDED.proof_hash,
      state_json = EXCLUDED.state_json,
      updated_at = NOW()
  `;

  for (const t of newTrades) {
    await sql`
      INSERT INTO vetodesk_forward_trades (
        id, session_id, candidate_id, symbol, action, side, price, exec_price,
        size_usd, spread_bps, slippage_bps, fee_usd, pnl_usd, guard_action,
        reason, trace_json, audit_hash
      )
      VALUES (
        ${t.id}, 'demo-tier1-primary', ${t.candidateId}, ${t.symbol}, ${t.action}, ${t.side},
        ${t.price}, ${t.execPrice}, ${t.sizeUsd}, ${t.spreadBps}, ${t.slippageBps},
        ${t.feeUsd}, ${t.pnlUsd}, ${t.guardAction}, ${t.reason},
        ${JSON.stringify(t.sixGateTrace)}::jsonb, ${t.auditHash}
      )
      ON CONFLICT (id) DO NOTHING
    `;
  }

  // Coalesce cron heartbeats (every 15 ticks = ~30m) while always logging trades or urgent/manual runs
  const shouldAudit =
    newTrades.length > 0 ||
    triggerSource !== "CF_CRON_2M" ||
    nextState.tickCount % 15 === 0;
  if (shouldAudit) {
    await recordNeonAuditEvent(env, {
      userId: actorId,
      eventType: triggerSource === "CF_CRON_2M" ? "FORWARD_TEST_CRON_TICK" : "FORWARD_TEST_TICK",
      actor: actorName,
      detail: `${triggerSource} [${fetchMode}] tick #${nextState.tickCount}: eq=$${nextState.equityUsd.toFixed(2)}, cpu=${nextState.computeBudget?.lastTickCpuMs ?? 0}ms, cf=${nextState.computeBudget?.cfComputeUsagePct ?? 0}%, newTrades=${newTrades.length}.`,
      metadata: {
        tickCount: nextState.tickCount,
        equityUsd: nextState.equityUsd,
        fetchMode,
        triggerSource,
        proofHash: nextState.proofHash.slice(0, 16),
      },
    });
  }

  return { session: nextState, newTrades, throttled: false, fetchMode };
}

export default worker;
