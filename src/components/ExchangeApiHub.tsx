"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Bot,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { useAppContext } from "./AppContext";
import {
  BOT_MODE_LABELS,
  CATEGORY_LABELS,
  EXCHANGE_BY_ID,
  EXCHANGE_CATALOG,
  type BotExecutionMode,
  type ExchangeCategory,
  type ExchangeSpec,
} from "@/lib/exchanges/catalog";

interface ConnectivityRow {
  id: string;
  name: string;
  category: ExchangeCategory;
  region: string;
  apolloParity: boolean;
  supportsSpot: boolean;
  supportsFutures: boolean;
  requiresPassphrase: boolean;
  passphraseLabel?: string;
  authMethod: string;
  apiDocsUrl: string;
  privateVerifySupported: boolean;
  status: "ONLINE" | "DEGRADED" | "GEO_RESTRICTED";
  httpStatus: number | null;
  latencyMs: number;
  samplePair: string;
  samplePrice: number | null;
  quoteCurrency: string;
  endpointHost: string;
  note: string | null;
}

interface ConnectivityReport {
  checkedAt: string;
  totalVenues: number;
  onlineCount: number;
  degradedCount: number;
  geoRestrictedCount: number;
  internationalOnline: number;
  nationalIdOnline: number;
  dexOnline: number;
  exchanges: ConnectivityRow[];
}

interface SavedBinding {
  id: string;
  exchangeId: string;
  exchangeName: string;
  category: ExchangeCategory;
  label: string;
  authMode: "PUBLIC_LIVE_FEED" | "AUTHENTICATED_API_KEY";
  apiKeyMasked: string;
  permissions: { read?: boolean; spot?: boolean; futures?: boolean; withdrawDisabled?: boolean; environment?: "MAINNET" | "TESTNET" };
  status: string;
  lastBalanceUsd: number | null;
  lastVerifiedAt: string | null;
  lastMessage: string | null;
  createdAt: string;
}

interface DexRoutePreviewData {
  checkedAt: string;
  quotes: Array<{
    pair: string;
    outAmountUi: number;
    effectivePrice: number;
    priceImpactPct: number;
    routeLabels: string[];
    latencyMs: number;
    status: "LIVE" | "ERROR";
  }>;
  meteoraPool: {
    pair: string;
    price: number;
    tvlUsd: number;
    aprPct: number;
    feeBps: number;
  } | null;
  solanaDevnet: {
    rpcHost: string;
    slot: number | null;
    latencyMs: number;
    status: "ONLINE" | "ERROR";
  };
}

interface BotDeployment {
  id: string;
  bindingId: string | null;
  exchangeId: string | null;
  exchangeName: string;
  exchangeAuthMode: string;
  strategyId: string;
  strategyName: string;
  method: string;
  pair: string;
  timeframe: string;
  capitalUsd: number;
  maxDrawdownCapPct: number;
  status: "ACTIVE" | "PAUSED" | "STOPPED";
  backtestReturnPct: number | null;
  backtestSharpe: number | null;
  lastSignal: string;
  createdAt: string;
}

interface VerifyResponse {
  verified: boolean;
  status: "VERIFIED_LIVE" | "KEY_REJECTED" | "PUBLIC_CONNECTED";
  balanceUsd: number | null;
  exchangeCode: string;
  message: string;
  latencyMs: number;
  endpointHost: string;
}

function fmtSamplePrice(price: number | null, quote: string): string {
  if (price === null || !Number.isFinite(price)) return "-";
  if (quote === "IDR") return `Rp ${Math.round(price).toLocaleString("en-US")}`;
  if (price >= 1000) return `$${price.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  return `$${price.toFixed(4)}`;
}

export function ExchangeApiHub() {
  const { token, refreshNeonHealth, openLoginModal } = useAppContext();

  const [conn, setConn] = useState<ConnectivityReport | null>(null);
  const [connLoading, setConnLoading] = useState(true);
  const [bindings, setBindings] = useState<SavedBinding[]>([]);
  const [bots, setBots] = useState<BotDeployment[]>([]);
  const [dbError, setDbError] = useState<string | null>(null);

  const [catFilter, setCatFilter] = useState<ExchangeCategory | "ALL">("ALL");
  const [search, setSearch] = useState("");
  const [apolloOnly, setApolloOnly] = useState(false);

  // Bind API Drawer state
  const [modalExchange, setModalExchange] = useState<ExchangeSpec | null>(null);
  const [bindMode, setBindMode] = useState<"AUTHENTICATED_API_KEY" | "PUBLIC_LIVE_FEED">(
    "AUTHENTICATED_API_KEY"
  );
  const [bindEnv, setBindEnv] = useState<"MAINNET" | "TESTNET">("TESTNET");
  const [dexPreview, setDexPreview] = useState<DexRoutePreviewData | null>(null);
  const [dexLoading, setDexLoading] = useState(false);
  const [bindLabel, setBindLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [permSpot, setPermSpot] = useState(true);
  const [permFutures, setPermFutures] = useState(false);
  const [withdrawConfirmed, setWithdrawConfirmed] = useState(true);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<VerifyResponse | null>(null);
  const [bindFeedback, setBindFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Deploy Bot Modal state
  const [deployOpen, setDeployOpen] = useState(false);
  const [deployBindingId, setDeployBindingId] = useState<string>("");
  const [deployMethod, setDeployMethod] = useState<BotExecutionMode>("SPOT_GRID");
  const [deployName, setDeployName] = useState("Spot Grid BTC/USDT");
  const [deployPair, setDeployPair] = useState("BTC/USDT");
  const [deployTf, setDeployTf] = useState("15m");
  const [deployCapital, setDeployCapital] = useState("5000");
  const [deployMaxDd, setDeployMaxDd] = useState("10");
  const [deploying, setDeploying] = useState(false);
  const [deployMsg, setDeployMsg] = useState<string | null>(null);

  const loadConnectivity = useCallback(async () => {
    setConnLoading(true);
    try {
      const res = await apiFetch<ConnectivityReport>("/api/exchanges/connectivity");
      if (res.ok && Array.isArray(res.data?.exchanges)) {
        setConn(res.data);
      }
    } finally {
      setConnLoading(false);
    }
  }, []);

  const loadUserRecords = useCallback(async () => {
    if (!token) return;
    setDbError(null);
    const [bRes, botRes] = await Promise.all([
      apiFetch<{ bindings?: SavedBinding[]; error?: string }>("/api/exchanges/bindings", {}, token),
      apiFetch<{ bots?: BotDeployment[]; error?: string }>("/api/bots/configs", {}, token),
    ]);
    if (bRes.ok) {
      setBindings(bRes.data.bindings ?? []);
    } else {
      setDbError(bRes.data.error || "Failed to load exchange bindings from Neon.");
    }
    if (botRes.ok) {
      setBots(botRes.data.bots ?? []);
    }
  }, [token]);

  const loadDexPreview = useCallback(async () => {
    setDexLoading(true);
    try {
      const res = await apiFetch<DexRoutePreviewData>("/api/dex/route-preview");
      if (res.ok && res.data?.quotes) {
        setDexPreview(res.data);
      }
    } finally {
      setDexLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConnectivity();
    loadUserRecords();
    loadDexPreview();
  }, [loadConnectivity, loadUserRecords, loadDexPreview]);

  const probeMap = useMemo(() => {
    const m = new Map<string, ConnectivityRow>();
    for (const r of conn?.exchanges ?? []) m.set(r.id, r);
    return m;
  }, [conn]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return EXCHANGE_CATALOG.filter((ex) => {
      if (catFilter !== "ALL" && ex.category !== catFilter) return false;
      if (apolloOnly && !ex.apolloParity) return false;
      if (q) {
        const hay = `${ex.id} ${ex.name} ${ex.region} ${ex.authMethod}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catFilter, search, apolloOnly]);

  const openBindModal = (spec: ExchangeSpec) => {
    if (!token) {
      openLoginModal();
      return;
    }
    setModalExchange(spec);
    setBindMode(spec.privateVerifySupported ? "AUTHENTICATED_API_KEY" : "PUBLIC_LIVE_FEED");
    setBindLabel(`${spec.name} Desk Connection`);
    setApiKey("");
    setApiSecret("");
    setPassphrase("");
    setPermSpot(spec.supportsSpot);
    setPermFutures(false);
    setWithdrawConfirmed(true);
    setTestResult(null);
    setBindFeedback(null);
  };

  const handleTestConnection = async () => {
    if (!modalExchange || !token) return;
    setTesting(true);
    setTestResult(null);
    setBindFeedback(null);
    try {
      const res = await apiFetch<VerifyResponse>(
        "/api/exchanges/test",
        {
          method: "POST",
          body: JSON.stringify({
            exchangeId: modalExchange.id,
            authMode: bindMode,
            environment: bindEnv,
            apiKey,
            apiSecret,
            passphrase,
          }),
        },
        token
      );
      setTestResult(res.data);
    } catch (err) {
      setBindFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : "Test connection request failed.",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveBinding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalExchange || !token) return;
    if (!withdrawConfirmed) {
      setBindFeedback({
        ok: false,
        msg: "Confirm that withdrawal permissions are DISABLED before binding.",
      });
      return;
    }
    setSaving(true);
    setBindFeedback(null);
    try {
      const res = await apiFetch<{ binding?: SavedBinding; error?: string; verify?: VerifyResponse }>(
        "/api/exchanges/bindings",
        {
          method: "POST",
          body: JSON.stringify({
            exchangeId: modalExchange.id,
            label: bindLabel,
            authMode: bindMode,
            environment: bindEnv,
            apiKey,
            apiSecret,
            passphrase,
            permissions: {
              read: true,
              spot: permSpot,
              futures: permFutures,
              withdrawDisabled: withdrawConfirmed,
              environment: bindEnv,
            },
          }),
        },
        token
      );
      if (!res.ok) {
        setBindFeedback({ ok: false, msg: res.data.error || "Failed to bind exchange." });
        return;
      }
      setBindFeedback({
        ok: true,
        msg: `Saved ${modalExchange.name} encrypted in Neon Postgres (${res.data.binding?.apiKeyMasked}).`,
      });
      if (res.data.verify) setTestResult(res.data.verify);
      await loadUserRecords();
      refreshNeonHealth();
    } finally {
      setSaving(false);
    }
  };

  const handleRebindBotVenue = async (botId: string, nextBindingId: string) => {
    if (!token) return;
    const res = await apiFetch(
      `/api/bots/configs/${encodeURIComponent(botId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ bindingId: nextBindingId || null }),
      },
      token
    );
    if (res.ok) {
      await loadUserRecords();
    }
  };

  const handleDeleteBinding = async (id: string) => {
    if (!token) return;
    const res = await apiFetch(`/api/exchanges/bindings/${encodeURIComponent(id)}`, { method: "DELETE" }, token);
    if (res.ok) {
      await loadUserRecords();
      refreshNeonHealth();
    }
  };

  const handleDeployBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setDeploying(true);
    setDeployMsg(null);
    try {
      const cap = Number(deployCapital);
      const dd = Number(deployMaxDd);
      const res = await apiFetch<{ bot?: BotDeployment; error?: string }>(
        "/api/bots/configs",
        {
          method: "POST",
          body: JSON.stringify({
            bindingId: deployBindingId || null,
            strategyId: `DESK-${deployMethod}-${deployPair.replace("/", "")}`,
            strategyName: deployName.trim() || `${BOT_MODE_LABELS[deployMethod]} ${deployPair}`,
            method: deployMethod,
            pair: deployPair.trim().toUpperCase(),
            timeframe: deployTf,
            capitalUsd: Number.isFinite(cap) && cap > 0 ? cap : 5000,
            maxDrawdownCapPct: Number.isFinite(dd) && dd > 0 ? dd : 10,
          }),
        },
        token
      );
      if (!res.ok) {
        setDeployMsg(res.data.error || "Failed to deploy bot.");
        return;
      }
      setDeployOpen(false);
      await loadUserRecords();
      refreshNeonHealth();
    } finally {
      setDeploying(false);
    }
  };

  const handleToggleBotStatus = async (bot: BotDeployment) => {
    if (!token) return;
    const next = bot.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    const res = await apiFetch(
      `/api/bots/configs/${encodeURIComponent(bot.id)}`,
      { method: "PATCH", body: JSON.stringify({ status: next }) },
      token
    );
    if (res.ok) await loadUserRecords();
  };

  const handleDeleteBot = async (id: string) => {
    if (!token) return;
    const res = await apiFetch(`/api/bots/configs/${encodeURIComponent(id)}`, { method: "DELETE" }, token);
    if (res.ok) {
      await loadUserRecords();
      refreshNeonHealth();
    }
  };

  const counts = {
    all: EXCHANGE_CATALOG.length,
    intl: EXCHANGE_CATALOG.filter((e) => e.category === "INTERNATIONAL_CEX").length,
    id: EXCHANGE_CATALOG.filter((e) => e.category === "NATIONAL_ID_CEX").length,
    dex: EXCHANGE_CATALOG.filter(
      (e) => e.category === "GLOBAL_DEX_PERP" || e.category === "SOLANA_DEX"
    ).length,
  };

  return (
    <div className="space-y-8">
      {/* Header & Live Telemetry Bar */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p
            className="font-mono text-[10px] font-bold uppercase tracking-widest"
            style={{ color: "var(--action-primary)" }}
          >
            APOLLOBOT-PARITY API HUB · AES-256-GCM NEON VAULT
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold">
            Universal Exchange API Management ({counts.all} Venues)
          </h2>
          <p className="mt-1 max-w-3xl text-sm" style={{ color: "var(--ink-secondary)" }}>
            Full parity with ApolloBot (`Binance, OKX, Bybit, Bitget, Gate.io, KuCoin, HTX,
            BingX, CoinW, MEXC`) plus BitMart, Kraken, Coinbase, Crypto.com, 8 Indonesian
            National CEXs (`Indodax, Tokocrypto, Pintu Pro, Reku, Bittime, Triv, Pluang,
            Ajaib`), Hyperliquid, Jupiter, Meteora DLMM, and Raydium/Orca.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (!token) {
                openLoginModal();
                return;
              }
              setDeployMsg(null);
              setDeployOpen(true);
            }}
            className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Deploy Bot Strategy</span>
          </button>
          <button
            type="button"
            onClick={loadConnectivity}
            disabled={connLoading}
            className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 font-mono text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${connLoading ? "animate-spin" : ""}`} />
            <span>Probe All {counts.all} Venues</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="ledger-card p-3.5">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Live Reachable
          </span>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums" style={{ color: "var(--data-cleared)" }}>
            {conn ? `${conn.onlineCount}/${conn.totalVenues}` : "..."}
          </p>
        </div>
        <div className="ledger-card p-3.5">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Intl CEX Online
          </span>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums">
            {conn ? `${conn.internationalOnline}/${counts.intl}` : "..."}
          </p>
        </div>
        <div className="ledger-card p-3.5">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            ID National Online
          </span>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums">
            {conn ? `${conn.nationalIdOnline}/${counts.id}` : "..."}
          </p>
        </div>
        <div className="ledger-card p-3.5">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            DEX &amp; Perp Online
          </span>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums">
            {conn ? `${conn.dexOnline}/${counts.dex}` : "..."}
          </p>
        </div>
        <div className="ledger-card p-3.5">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Bound in Neon DB
          </span>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums" style={{ color: "var(--data-telemetry)" }}>
            {bindings.length}
          </p>
        </div>
        <div className="ledger-card p-3.5">
          <span className="font-mono text-[10px] uppercase" style={{ color: "var(--ink-muted)" }}>
            Active Bot Configs
          </span>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums">
            {bots.filter((b) => b.status === "ACTIVE").length}/{bots.length}
          </p>
        </div>
      </div>

      {dbError && (
        <div
          className="rounded border px-4 py-2.5 font-mono text-xs"
          style={{
            backgroundColor: "var(--data-rejected-bg)",
            color: "var(--data-rejected)",
            borderColor: "var(--data-rejected)",
          }}
        >
          {dbError}
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "ALL" as const, label: `All (${counts.all})` },
            { id: "INTERNATIONAL_CEX" as const, label: `International CEX (${counts.intl})` },
            { id: "NATIONAL_ID_CEX" as const, label: `Indonesia CEX (${counts.id})` },
            { id: "GLOBAL_DEX_PERP" as const, label: "Global Perp DEX (1)" },
            { id: "SOLANA_DEX" as const, label: "Solana DEX / LP (3)" },
          ].map((tab) => {
            const active = catFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCatFilter(tab.id)}
                className="rounded px-3 py-1.5 font-mono text-xs font-medium transition-colors"
                style={{
                  backgroundColor: active ? "var(--ink-primary)" : "var(--bg-surface)",
                  color: active ? "var(--bg-canvas)" : "var(--ink-secondary)",
                  border: "1px solid var(--border-hairline)",
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-xs" style={{ color: "var(--ink-secondary)" }}>
            <input
              type="checkbox"
              checked={apolloOnly}
              onChange={(e) => setApolloOnly(e.target.checked)}
            />
            <span>ApolloBot Parity Only</span>
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2" style={{ color: "var(--ink-muted)" }} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search exchange..."
              className="rounded border py-1.5 pl-8 pr-3 font-mono text-xs outline-none"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
                color: "var(--ink-primary)",
              }}
            />
          </div>
        </div>
      </div>

      {/* Exchange Connectivity & Bind Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {filteredCatalog.map((spec) => {
          const probe = probeMap.get(spec.id);
          const boundCount = bindings.filter((b) => b.exchangeId === spec.id).length;
          const status = probe?.status ?? (connLoading ? "DEGRADED" : "DEGRADED");
          const statusColor =
            status === "ONLINE"
              ? "var(--data-cleared)"
              : status === "GEO_RESTRICTED"
                ? "var(--data-challenged)"
                : "var(--ink-muted)";
          const statusBg =
            status === "ONLINE"
              ? "var(--data-cleared-bg)"
              : status === "GEO_RESTRICTED"
                ? "var(--data-challenged-bg)"
                : "var(--bg-sunken)";

          return (
            <div key={spec.id} className="ledger-card flex flex-col justify-between p-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold">{spec.name}</h3>
                    <p className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                      {CATEGORY_LABELS[spec.category]} · {spec.region}
                    </p>
                  </div>
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase"
                    style={{ backgroundColor: statusBg, color: statusColor }}
                  >
                    {connLoading && !probe ? "PING" : status}
                  </span>
                </div>

                <div className="ledger-sunken mt-3 grid grid-cols-2 gap-2 p-2.5 font-mono text-[11px]">
                  <div>
                    <span className="block text-[9px] uppercase" style={{ color: "var(--ink-muted)" }}>
                      {spec.publicTickerLabel}
                    </span>
                    <span className="font-bold tabular-nums">
                      {probe ? fmtSamplePrice(probe.samplePrice, probe.quoteCurrency) : "..."}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="block text-[9px] uppercase" style={{ color: "var(--ink-muted)" }}>
                      Latency
                    </span>
                    <span className="font-bold tabular-nums">
                      {probe ? `${probe.latencyMs} ms` : "-"}
                    </span>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap gap-1 font-mono text-[10px]">
                  <span className="rounded border px-1.5 py-0.5" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-secondary)" }}>
                    {spec.authMethod}
                  </span>
                  {spec.apolloParity && (
                    <span className="rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--data-telemetry-bg)", color: "var(--data-telemetry)" }}>
                      APOLLO PARITY
                    </span>
                  )}
                  {spec.requiresPassphrase && (
                    <span className="rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--data-challenged-bg)", color: "var(--data-challenged)" }}>
                      PASSPHRASE
                    </span>
                  )}
                  {boundCount > 0 && (
                    <span className="rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--data-cleared-bg)", color: "var(--data-cleared)" }}>
                      {boundCount} BOUND
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-3 flex items-center gap-2 pt-2 border-t" style={{ borderColor: "var(--border-hairline)" }}>
                <button
                  type="button"
                  onClick={() => openBindModal(spec)}
                  className="btn-primary flex flex-1 items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Bind API</span>
                </button>
                <a
                  href={spec.apiDocsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${spec.name} API documentation`}
                  className="btn-secondary inline-flex h-8 w-8 items-center justify-center"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          );
        })}
      </div>

      {/* Live DEX Route & Swap Quote Tester (Jupiter v1 + Meteora DLMM + Solana Devnet) */}
      <section className="ledger-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5" style={{ borderColor: "var(--border-hairline)" }}>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
            <h3 className="font-display text-base font-bold">
              Live Solana DEX Route &amp; Swap Quote Preview
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {dexPreview?.solanaDevnet && (
              <span
                className="rounded px-2 py-0.5 font-mono text-[10px] font-bold"
                style={{
                  backgroundColor: dexPreview.solanaDevnet.status === "ONLINE" ? "var(--data-cleared-bg)" : "var(--data-rejected-bg)",
                  color: dexPreview.solanaDevnet.status === "ONLINE" ? "var(--data-cleared)" : "var(--data-rejected)",
                }}
              >
                Devnet Slot {dexPreview.solanaDevnet.slot ? dexPreview.solanaDevnet.slot.toLocaleString("en-US") : "-"} ({dexPreview.solanaDevnet.latencyMs}ms)
              </span>
            )}
            <button
              type="button"
              disabled={dexLoading}
              onClick={loadDexPreview}
              className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 font-mono text-[10px]"
            >
              <RefreshCw className={`h-3 w-3 ${dexLoading ? "animate-spin" : ""}`} />
              <span>Quote Live</span>
            </button>
          </div>
        </div>
        <div className="grid gap-3 p-4 font-mono text-xs sm:grid-cols-2 lg:grid-cols-4">
          {(dexPreview?.quotes ?? []).map((q) => (
            <div key={q.pair} className="ledger-sunken p-3">
              <div className="flex items-center justify-between text-[10px]">
                <span style={{ color: "var(--ink-muted)" }}>{q.pair} (1 SOL)</span>
                <span style={{ color: q.status === "LIVE" ? "var(--data-cleared)" : "var(--data-rejected)" }}>
                  {q.status} · {q.latencyMs}ms
                </span>
              </div>
              <strong className="mt-1 block text-sm tabular-nums">
                {q.outAmountUi > 0 ? q.outAmountUi.toFixed(q.outAmountUi > 10 ? 4 : 6) : "-"}
              </strong>
              <span className="mt-0.5 block truncate text-[10px]" style={{ color: "var(--ink-muted)" }}>
                Route: {q.routeLabels.join(" + ") || "Jupiter v1"} · Impact {q.priceImpactPct}%
              </span>
            </div>
          ))}
          {dexPreview?.meteoraPool && (
            <div className="ledger-sunken p-3">
              <div className="flex items-center justify-between text-[10px]">
                <span style={{ color: "var(--ink-muted)" }}>Meteora {dexPreview.meteoraPool.pair}</span>
                <span style={{ color: "var(--data-cleared)" }}>LIVE</span>
              </div>
              <strong className="mt-1 block text-sm tabular-nums" style={{ color: "var(--data-cleared)" }}>
                {dexPreview.meteoraPool.aprPct.toFixed(1)}% APR
              </strong>
              <span className="mt-0.5 block text-[10px]" style={{ color: "var(--ink-muted)" }}>
                TVL ${(dexPreview.meteoraPool.tvlUsd / 1e6).toFixed(2)}M · Fee {dexPreview.meteoraPool.feeBps} bps
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Saved Exchange Bindings (Neon Postgres) */}
      <section className="ledger-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5" style={{ borderColor: "var(--border-hairline)" }}>
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
            <h3 className="font-display text-base font-bold">
              Bound Exchanges (Encrypted AES-256-GCM in Neon Postgres)
            </h3>
          </div>
          <span className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
            {bindings.length} saved record(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr
                className="border-b font-mono text-[10px] uppercase"
                style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-sunken)", color: "var(--ink-muted)" }}
              >
                <th className="px-4 py-2.5">Exchange</th>
                <th className="px-4 py-2.5">Label</th>
                <th className="px-4 py-2.5">Auth Mode</th>
                <th className="px-4 py-2.5">Key (Masked)</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Balance (USD)</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y font-mono" style={{ borderColor: "var(--border-hairline)" }}>
              {bindings.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center" style={{ color: "var(--ink-muted)" }}>
                    {token ? (
                      <>No exchange bindings yet. Click &quot;Bind API&quot; on any venue above to connect live API keys or public market feeds.</>
                    ) : (
                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <span>Read-only public view. Sign in to view or bind encrypted API keys in Neon Postgres.</span>
                        <button type="button" onClick={openLoginModal} className="btn-primary px-3 py-1 font-mono text-[11px] font-bold">
                          Sign In
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                bindings.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-3 font-bold">{b.exchangeName}</td>
                    <td className="px-4 py-3">{b.label}</td>
                    <td className="px-4 py-3 text-[11px]">
                      {b.authMode}
                      {b.permissions?.environment === "TESTNET" && (
                        <span
                          className="ml-1.5 rounded px-1.5 py-0.5 text-[9px] font-bold"
                          style={{ backgroundColor: "var(--data-challenged-bg)", color: "var(--data-challenged)" }}
                        >
                          TESTNET
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">{b.apiKeyMasked}</td>
                    <td className="px-4 py-3">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor: "var(--data-cleared-bg)",
                          color: "var(--data-cleared)",
                        }}
                      >
                        {b.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {b.lastBalanceUsd !== null ? `$${b.lastBalanceUsd.toLocaleString("en-US")}` : "N/A"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setDeployBindingId(b.id);
                            setDeployName(`${b.exchangeName} Spot Grid`);
                            setDeployOpen(true);
                          }}
                          className="btn-secondary px-2 py-1 text-[10px]"
                        >
                          Deploy Bot
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBinding(b.id)}
                          aria-label={`Delete ${b.exchangeName} binding`}
                          className="btn-secondary p-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" style={{ color: "var(--data-rejected)" }} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Active Bot Deployments (Neon Postgres) */}
      <section className="ledger-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5" style={{ borderColor: "var(--border-hairline)" }}>
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4" style={{ color: "var(--action-primary)" }} />
            <h3 className="font-display text-base font-bold">
              Bot Strategy Deployments (Neon Postgres)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!token) {
                openLoginModal();
                return;
              }
              setDeployOpen(true);
            }}
            className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 font-mono text-[11px]"
          >
            <Plus className="h-3 w-3" />
            <span>New Bot</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead>
              <tr
                className="border-b font-mono text-[10px] uppercase"
                style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-sunken)", color: "var(--ink-muted)" }}
              >
                <th className="px-4 py-2.5">Strategy</th>
                <th className="px-4 py-2.5">Exchange</th>
                <th className="px-4 py-2.5">Method / Pair</th>
                <th className="px-4 py-2.5 text-right">Capital</th>
                <th className="px-4 py-2.5 text-right">MaxDD Cap</th>
                <th className="px-4 py-2.5 text-right">Backtest</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y font-mono" style={{ borderColor: "var(--border-hairline)" }}>
              {bots.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center" style={{ color: "var(--ink-muted)" }}>
                    {token ? (
                      "No bot deployments found."
                    ) : (
                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <span>Read-only public view. Sign in to view or deploy cloud bots in Neon Postgres.</span>
                        <button type="button" onClick={openLoginModal} className="btn-primary px-3 py-1 font-mono text-[11px] font-bold">
                          Sign In
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                bots.map((bot) => (
                  <tr key={bot.id}>
                    <td className="px-4 py-3">
                      <span className="block font-sans text-xs font-semibold">{bot.strategyName}</span>
                      <span className="text-[10px]" style={{ color: "var(--ink-muted)" }}>{bot.strategyId}</span>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Assign exchange for ${bot.strategyName}`}
                        value={bot.bindingId ?? ""}
                        onChange={(e) => handleRebindBotVenue(bot.id, e.target.value)}
                        className="rounded border px-2 py-1 text-[11px]"
                        style={{
                          backgroundColor: "var(--bg-sunken)",
                          borderColor: bot.bindingId ? "var(--data-cleared)" : "var(--border-hairline)",
                          color: "var(--ink-primary)",
                        }}
                      >
                        <option value="">Paper Engine (Unbound)</option>
                        {bindings.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.exchangeName} ({b.permissions?.environment === "TESTNET" ? "Testnet" : "Live"})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      {bot.method} · {bot.pair} ({bot.timeframe})
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">${bot.capitalUsd.toLocaleString("en-US")}</td>
                    <td className="px-4 py-3 text-right tabular-nums">-{bot.maxDrawdownCapPct.toFixed(1)}%</td>
                    <td className="px-4 py-3 text-right tabular-nums" style={{ color: "var(--data-cleared)" }}>
                      {bot.backtestReturnPct !== null ? `+${bot.backtestReturnPct.toFixed(2)}%` : "-"}
                      {bot.backtestSharpe !== null ? ` / SR ${bot.backtestSharpe.toFixed(2)}` : ""}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor: bot.status === "ACTIVE" ? "var(--data-cleared-bg)" : "var(--data-challenged-bg)",
                          color: bot.status === "ACTIVE" ? "var(--data-cleared)" : "var(--data-challenged)",
                        }}
                      >
                        {bot.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleBotStatus(bot)}
                          className="btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[10px]"
                        >
                          {bot.status === "ACTIVE" ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                          <span>{bot.status === "ACTIVE" ? "Pause" : "Resume"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBot(bot.id)}
                          aria-label={`Delete bot ${bot.strategyName}`}
                          className="btn-secondary p-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" style={{ color: "var(--data-rejected)" }} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bind Exchange Modal (ApolloBot Workflow) */}
      {modalExchange && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(14, 16, 19, 0.72)" }}
          role="dialog"
          aria-modal="true"
        >
          <div className="ledger-card max-h-[90vh] w-full max-w-xl overflow-y-auto">
            <div className="ledger-rule-triad" />
            <form onSubmit={handleSaveBinding} className="p-6">
              <div className="flex items-start justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
                <div>
                  <p className="font-mono text-[10px] font-bold uppercase" style={{ color: "var(--action-primary)" }}>
                    BIND EXCHANGE API · {modalExchange.authMethod}
                  </p>
                  <h3 className="font-display text-lg font-bold">{modalExchange.name}</h3>
                  <p className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                    {CATEGORY_LABELS[modalExchange.category]} · {modalExchange.region}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setModalExchange(null)}
                  aria-label="Close modal"
                  className="btn-secondary p-1.5"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Auth Mode Toggle */}
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBindMode("AUTHENTICATED_API_KEY")}
                  className="rounded border px-3 py-2 text-left text-xs transition-colors"
                  style={{
                    borderColor: bindMode === "AUTHENTICATED_API_KEY" ? "var(--action-primary)" : "var(--border-hairline)",
                    backgroundColor: bindMode === "AUTHENTICATED_API_KEY" ? "var(--bg-sunken)" : "var(--bg-surface)",
                  }}
                >
                  <span className="block font-semibold">Authenticated API Key</span>
                  <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    Live private auth + balance check
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setBindMode("PUBLIC_LIVE_FEED")}
                  className="rounded border px-3 py-2 text-left text-xs transition-colors"
                  style={{
                    borderColor: bindMode === "PUBLIC_LIVE_FEED" ? "var(--action-primary)" : "var(--border-hairline)",
                    backgroundColor: bindMode === "PUBLIC_LIVE_FEED" ? "var(--bg-sunken)" : "var(--bg-surface)",
                  }}
                >
                  <span className="block font-semibold">Public Market Sync</span>
                  <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                    Zero key needed (Paper mode)
                  </span>
                </button>
              </div>

              {/* Environment Selector: Mainnet vs Testnet/Demo */}
              <div className="mt-3 grid grid-cols-2 gap-2">
                {(["TESTNET", "MAINNET"] as const).map((envOpt) => (
                  <button
                    key={envOpt}
                    type="button"
                    onClick={() => setBindEnv(envOpt)}
                    className="rounded border px-3 py-1.5 font-mono text-[11px] font-bold transition-colors"
                    style={{
                      borderColor: bindEnv === envOpt ? "var(--data-cleared)" : "var(--border-hairline)",
                      backgroundColor: bindEnv === envOpt ? "var(--data-cleared-bg)" : "var(--bg-surface)",
                      color: bindEnv === envOpt ? "var(--data-cleared)" : "var(--ink-muted)",
                    }}
                  >
                    {envOpt === "TESTNET" ? "TESTNET / DEMO (Safe)" : "MAINNET (Live API)"}
                  </button>
                ))}
              </div>

              {/* Security Checklist */}
              <div className="ledger-sunken mt-4 p-3.5 text-xs">
                <p className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase" style={{ color: "var(--data-cleared)" }}>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Minimum Privilege Rules</span>
                </p>
                <ul className="mt-1.5 space-y-1 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                  {modalExchange.permissionsGuide.map((g) => (
                    <li key={g}>- {g}</li>
                  ))}
                </ul>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                    Connection Label
                  </label>
                  <input
                    type="text"
                    value={bindLabel}
                    onChange={(e) => setBindLabel(e.target.value)}
                    className="w-full rounded border px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                    required
                  />
                </div>

                {bindMode === "AUTHENTICATED_API_KEY" && (
                  <>
                    <div>
                      <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                        {modalExchange.keyLabel}
                      </label>
                      <input
                        type="text"
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        autoComplete="off"
                        placeholder={modalExchange.authMethod === "WALLET_ADDRESS" ? "Paste PUBLIC wallet address only" : "Paste exchange API key"}
                        className="w-full rounded border px-3 py-2 font-mono text-xs outline-none"
                        style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                        required
                      />
                    </div>
                    {modalExchange.secretRequired && (
                      <div>
                        <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                          API Secret (AES-256-GCM Encrypted at Rest)
                        </label>
                        <input
                          type="password"
                          value={apiSecret}
                          onChange={(e) => setApiSecret(e.target.value)}
                          autoComplete="new-password"
                          placeholder="Paste exchange API secret"
                          className="w-full rounded border px-3 py-2 font-mono text-xs outline-none"
                          style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                          required
                        />
                      </div>
                    )}
                    {modalExchange.requiresPassphrase && (
                      <div>
                        <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                          {modalExchange.passphraseLabel || "API Passphrase"}
                        </label>
                        <input
                          type="password"
                          value={passphrase}
                          onChange={(e) => setPassphrase(e.target.value)}
                          autoComplete="new-password"
                          placeholder="Enter exact passphrase/memo"
                          className="w-full rounded border px-3 py-2 font-mono text-xs outline-none"
                          style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                          required
                        />
                      </div>
                    )}
                  </>
                )}

                <div className="flex flex-wrap gap-4 pt-1 text-xs">
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={permSpot} onChange={(e) => setPermSpot(e.target.checked)} />
                    <span>Spot Trading</span>
                  </label>
                  {modalExchange.supportsFutures && (
                    <label className="inline-flex items-center gap-1.5">
                      <input type="checkbox" checked={permFutures} onChange={(e) => setPermFutures(e.target.checked)} />
                      <span>Futures / Perp</span>
                    </label>
                  )}
                  <label className="inline-flex items-center gap-1.5 font-semibold" style={{ color: "var(--data-cleared)" }}>
                    <input
                      type="checkbox"
                      checked={withdrawConfirmed}
                      onChange={(e) => setWithdrawConfirmed(e.target.checked)}
                    />
                    <span>Withdrawals DISABLED</span>
                  </label>
                </div>
              </div>

              {testResult && (
                <div
                  className="mt-4 rounded border p-3 font-mono text-xs"
                  style={{
                    backgroundColor: testResult.verified ? "var(--data-cleared-bg)" : "var(--data-rejected-bg)",
                    color: testResult.verified ? "var(--data-cleared)" : "var(--data-rejected)",
                    borderColor: testResult.verified ? "var(--data-cleared)" : "var(--data-rejected)",
                  }}
                >
                  <p className="font-bold">
                    {testResult.status} ({testResult.exchangeCode}) · {testResult.latencyMs} ms · {testResult.endpointHost}
                  </p>
                  <p className="mt-1">{testResult.message}</p>
                </div>
              )}

              {bindFeedback && (
                <div
                  className="mt-3 rounded border p-2.5 font-mono text-xs"
                  style={{
                    backgroundColor: bindFeedback.ok ? "var(--data-cleared-bg)" : "var(--data-rejected-bg)",
                    color: bindFeedback.ok ? "var(--data-cleared)" : "var(--data-rejected)",
                    borderColor: bindFeedback.ok ? "var(--data-cleared)" : "var(--data-rejected)",
                  }}
                >
                  {bindFeedback.msg}
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testing}
                  className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 font-mono text-xs"
                >
                  <Activity className={`h-3.5 w-3.5 ${testing ? "animate-spin" : ""}`} />
                  <span>{testing ? "Testing Live..." : "Test Connection Live"}</span>
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{saving ? "Encrypting & Saving..." : "Encrypt & Save to Neon DB"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deploy Bot Modal */}
      {deployOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(14, 16, 19, 0.72)" }}
          role="dialog"
          aria-modal="true"
        >
          <div className="ledger-card w-full max-w-lg">
            <div className="ledger-rule-triad" />
            <form onSubmit={handleDeployBot} className="p-6 space-y-3.5">
              <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
                <h3 className="font-display text-lg font-bold">Deploy Bot Strategy to Neon DB</h3>
                <button type="button" onClick={() => setDeployOpen(false)} className="btn-secondary p-1.5">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                  Target Exchange Binding
                </label>
                <select
                  value={deployBindingId}
                  onChange={(e) => setDeployBindingId(e.target.value)}
                  className="w-full rounded border px-3 py-2 text-xs outline-none"
                  style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                >
                  <option value="">Paper Engine (Unbound Simulation)</option>
                  {bindings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.exchangeName} — {b.label} ({b.apiKeyMasked})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                    Strategy Mode
                  </label>
                  <select
                    value={deployMethod}
                    onChange={(e) => setDeployMethod(e.target.value as BotExecutionMode)}
                    className="w-full rounded border px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                  >
                    {(Object.keys(BOT_MODE_LABELS) as BotExecutionMode[]).map((m) => (
                      <option key={m} value={m}>
                        {BOT_MODE_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                    Timeframe
                  </label>
                  <select
                    value={deployTf}
                    onChange={(e) => setDeployTf(e.target.value)}
                    className="w-full rounded border px-3 py-2 text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                  >
                    {["1m", "5m", "15m", "1h", "4h", "1d"].map((tf) => (
                      <option key={tf} value={tf}>
                        {tf}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                  Bot Name
                </label>
                <input
                  type="text"
                  value={deployName}
                  onChange={(e) => setDeployName(e.target.value)}
                  className="w-full rounded border px-3 py-2 text-xs outline-none"
                  style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                  required
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                    Pair
                  </label>
                  <input
                    type="text"
                    value={deployPair}
                    onChange={(e) => setDeployPair(e.target.value)}
                    className="w-full rounded border px-3 py-2 font-mono text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                    Capital (USD)
                  </label>
                  <input
                    type="number"
                    min={10}
                    value={deployCapital}
                    onChange={(e) => setDeployCapital(e.target.value)}
                    className="w-full rounded border px-3 py-2 font-mono text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[10px] font-bold uppercase" style={{ color: "var(--ink-muted)" }}>
                    MaxDD Cap (%)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={deployMaxDd}
                    onChange={(e) => setDeployMaxDd(e.target.value)}
                    className="w-full rounded border px-3 py-2 font-mono text-xs outline-none"
                    style={{ backgroundColor: "var(--bg-sunken)", borderColor: "var(--border-hairline)", color: "var(--ink-primary)" }}
                  />
                </div>
              </div>

              {deployMsg && (
                <p className="font-mono text-xs" style={{ color: "var(--data-rejected)" }}>
                  {deployMsg}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setDeployOpen(false)} className="btn-secondary px-3 py-2 text-xs">
                  Cancel
                </button>
                <button type="submit" disabled={deploying} className="btn-primary px-4 py-2 text-xs font-semibold">
                  {deploying ? "Saving..." : "Save & Activate Bot"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Lookup Summary */}
      <div className="ledger-sunken px-4 py-3 font-mono text-[11px]" style={{ color: "var(--ink-secondary)" }}>
        Supported catalog IDs verified: {EXCHANGE_BY_ID.size} total venues (14 International CEX, 8 Indonesian National CEX, 1 Global Perp DEX, 3 Solana DEX/LP). All credentials encrypted via WebCrypto AES-256-GCM before storage in Neon PostgreSQL.
      </div>
    </div>
  );
}
