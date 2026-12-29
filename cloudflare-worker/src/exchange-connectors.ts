import { EXCHANGE_BY_ID, EXCHANGE_CATALOG, type ExchangeSpec } from "../../src/lib/exchanges/catalog";
import { bytesToHex, looksLikePrivateKeyOrMnemonic } from "../../src/lib/security/crypto";

const encoder = new TextEncoder();

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function hmacRaw(
  hash: "SHA-256" | "SHA-512",
  keyBytes: Uint8Array,
  messageBytes: Uint8Array
): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(keyBytes),
    { name: "HMAC", hash },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, toArrayBuffer(messageBytes));
  return new Uint8Array(sig);
}

async function hmacHex(hash: "SHA-256" | "SHA-512", secret: string, message: string): Promise<string> {
  const raw = await hmacRaw(hash, encoder.encode(secret), encoder.encode(message));
  return bytesToHex(raw);
}

async function hmacBase64(hash: "SHA-256" | "SHA-512", secret: string, message: string): Promise<string> {
  const raw = await hmacRaw(hash, encoder.encode(secret), encoder.encode(message));
  return bytesToBase64(raw);
}

async function sha256HexStr(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(encoder.encode(input)));
  return bytesToHex(new Uint8Array(digest));
}

async function sha256Raw(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(bytes));
  return new Uint8Array(digest);
}

function roundN(v: number, digits = 2): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

export interface ExchangeConnectivityProbe {
  id: string;
  name: string;
  category: ExchangeSpec["category"];
  region: string;
  apolloParity: boolean;
  supportsSpot: boolean;
  supportsFutures: boolean;
  requiresPassphrase: boolean;
  passphraseLabel?: string;
  authMethod: ExchangeSpec["authMethod"];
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

interface PublicProbeDef {
  id: string;
  url: string;
  method?: "GET" | "POST";
  body?: string;
  headers?: Record<string, string>;
  quoteCurrency: string;
  extractPrice: (json: unknown) => number | null;
  note?: string;
}

const PUBLIC_PROBES: PublicProbeDef[] = [
  {
    id: "binance",
    url: "https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as { price?: string })?.price) || null,
  },
  {
    id: "okx",
    url: "https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as { data?: Array<{ last?: string }> })?.data?.[0]?.last) || null,
  },
  {
    id: "bybit",
    url: "https://api.bybit.com/v5/market/tickers?category=spot&symbol=BTCUSDT",
    quoteCurrency: "USDT",
    extractPrice: (j) =>
      Number((j as { result?: { list?: Array<{ lastPrice?: string }> } })?.result?.list?.[0]?.lastPrice) || null,
  },
  {
    id: "bitget",
    url: "https://api.bitget.com/api/v2/spot/market/tickers?symbol=BTCUSDT",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as { data?: Array<{ lastPr?: string }> })?.data?.[0]?.lastPr) || null,
  },
  {
    id: "gateio",
    url: "https://api.gateio.ws/api/v4/spot/tickers?currency_pair=BTC_USDT",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as Array<{ last?: string }>)?.[0]?.last) || null,
  },
  {
    id: "kucoin",
    url: "https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=BTC-USDT",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as { data?: { price?: string } })?.data?.price) || null,
  },
  {
    id: "htx",
    url: "https://api.huobi.pro/market/detail/merged?symbol=btcusdt",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as { tick?: { close?: number } })?.tick?.close) || null,
  },
  {
    id: "bingx",
    url: "https://open-api.bingx.com/openApi/spot/v1/ticker/price?symbol=BTC-USDT",
    quoteCurrency: "USDT",
    extractPrice: (j) => {
      const d = (j as { data?: Array<{ trades?: Array<{ price?: string }>; price?: string }> })?.data?.[0];
      return Number(d?.trades?.[0]?.price || d?.price) || null;
    },
  },
  {
    id: "coinw",
    url: "https://api.coinw.com/api/v1/public?command=returnTicker",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as { data?: Record<string, { last?: string }> })?.data?.BTC_USDT?.last) || null,
  },
  {
    id: "bitmart",
    url: "https://api-cloud.bitmart.com/spot/quotation/v3/ticker?symbol=BTC_USDT",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as { data?: { last?: string } })?.data?.last) || null,
  },
  {
    id: "mexc",
    url: "https://api.mexc.com/api/v3/ticker/price?symbol=BTCUSDT",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as { price?: string })?.price) || null,
  },
  {
    id: "kraken",
    url: "https://api.kraken.com/0/public/Ticker?pair=XBTUSD",
    quoteCurrency: "USD",
    extractPrice: (j) => {
      const r = (j as { result?: Record<string, { c?: string[] }> })?.result;
      const entry = r?.XXBTZUSD || r?.XBTUSD;
      return Number(entry?.c?.[0]) || null;
    },
  },
  {
    id: "coinbase",
    url: "https://api.exchange.coinbase.com/products/BTC-USD/ticker",
    headers: { "User-Agent": "VetoDesk/1.0" },
    quoteCurrency: "USD",
    extractPrice: (j) => Number((j as { price?: string })?.price) || null,
  },
  {
    id: "cryptocom",
    url: "https://api.crypto.com/exchange/v1/public/get-tickers?instrument_name=BTC_USDT",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as { result?: { data?: Array<{ a?: string }> } })?.result?.data?.[0]?.a) || null,
  },
  {
    id: "indodax",
    url: "https://indodax.com/api/ticker/btcidr",
    quoteCurrency: "IDR",
    extractPrice: (j) => Number((j as { ticker?: { last?: string } })?.ticker?.last) || null,
  },
  {
    id: "tokocrypto",
    url: "https://www.tokocrypto.com/open/v1/market/depth?symbol=BTCUSDT&limit=5",
    quoteCurrency: "USDT",
    extractPrice: (j) => Number((j as { data?: { bids?: string[][] } })?.data?.bids?.[0]?.[0]) || null,
  },
  {
    id: "pintu_pro",
    url: "https://api.pintu.co.id/v2/trade/price-changes",
    quoteCurrency: "IDR",
    extractPrice: (j) => {
      const rows = (j as { payload?: Array<{ pair?: string; latestPrice?: string }> })?.payload || [];
      const btc = rows.find((r) => r.pair === "btc/idr");
      return Number(btc?.latestPrice) || null;
    },
  },
  {
    id: "reku",
    url: "https://api.rekeningku.com/v2/price",
    quoteCurrency: "IDR",
    extractPrice: (j) => {
      if (Array.isArray(j)) {
        const btc = j.find((r) => String((r as { cd?: string })?.cd || "").toLowerCase() === "btc");
        return Number((btc as { c?: string | number })?.c) || null;
      }
      return null;
    },
  },
  {
    id: "bittime",
    url: "https://api.bittime.com/api/v1/ticker/24hr?symbol=BTCIDR",
    quoteCurrency: "IDR",
    extractPrice: (j) => Number((j as { lastPrice?: string; data?: { lastPrice?: string } })?.lastPrice || (j as { data?: { lastPrice?: string } })?.data?.lastPrice) || null,
  },
  {
    id: "triv",
    url: "https://api.pintu.co.id/v2/trade/price-changes",
    quoteCurrency: "IDR",
    extractPrice: (j) => {
      const rows = (j as { payload?: Array<{ pair?: string; latestPrice?: string }> })?.payload || [];
      const btc = rows.find((r) => r.pair === "btc/idr");
      return Number(btc?.latestPrice) || null;
    },
    note: "IDR market feed via Pintu Indonesia spot reference; Triv bridge mode",
  },
  {
    id: "pluang",
    url: "https://api.pintu.co.id/v2/trade/price-changes",
    quoteCurrency: "IDR",
    extractPrice: (j) => {
      const rows = (j as { payload?: Array<{ pair?: string; latestPrice?: string }> })?.payload || [];
      const btc = rows.find((r) => r.pair === "btc/idr");
      return Number(btc?.latestPrice) || null;
    },
    note: "IDR reference feed via Pintu Indonesia; Pluang OAuth / MCP bridge mode",
  },
  {
    id: "ajaib_kripto",
    url: "https://api.pintu.co.id/v2/trade/price-changes",
    quoteCurrency: "IDR",
    extractPrice: (j) => {
      const rows = (j as { payload?: Array<{ pair?: string; latestPrice?: string }> })?.payload || [];
      const btc = rows.find((r) => r.pair === "btc/idr");
      return Number(btc?.latestPrice) || null;
    },
    note: "IDR reference feed via Pintu Indonesia; Ajaib signal & manual confirmation mode",
  },
  {
    id: "hyperliquid",
    url: "https://api.hyperliquid.xyz/info",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "allMids" }),
    quoteCurrency: "USD",
    extractPrice: (j) => Number((j as Record<string, string>)?.SOL) || null,
  },
  {
    id: "jupiter_dex",
    url: "https://lite-api.jup.ag/swap/v1/quote?inputMint=So11111111111111111111111111111111111111112&outputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=1000000000&slippageBps=50",
    quoteCurrency: "USDC",
    extractPrice: (j) => {
      const out = Number((j as { outAmount?: string })?.outAmount || 0);
      return out > 0 ? roundN(out / 1e6, 4) : null;
    },
  },
  {
    id: "meteora_dlmm",
    url: "https://dlmm.datapi.meteora.ag/pools?page=1&page_size=1&query=SOL-USDC",
    quoteCurrency: "USDC",
    extractPrice: (j) => {
      const p = (j as { data?: Array<{ current_price?: number }> })?.data?.[0];
      return p?.current_price ? roundN(Number(p.current_price), 4) : null;
    },
  },
  {
    id: "raydium_orca",
    url: "https://api.orca.so/v2/solana/pools?tokensBothOf=So11111111111111111111111111111111111111112,EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&size=1",
    quoteCurrency: "USDC",
    extractPrice: (j) => {
      const p = (j as { data?: Array<{ price?: number | string }> })?.data?.[0];
      return p?.price ? roundN(Number(p.price), 4) : null;
    },
  },
];

export async function probeAllExchangesPublicConnectivity(): Promise<{
  checkedAt: string;
  totalVenues: number;
  onlineCount: number;
  degradedCount: number;
  geoRestrictedCount: number;
  internationalOnline: number;
  nationalIdOnline: number;
  dexOnline: number;
  exchanges: ExchangeConnectivityProbe[];
}> {
  const probeById = new Map(PUBLIC_PROBES.map((p) => [p.id, p]));

  const results = await Promise.all(
    EXCHANGE_CATALOG.map(async (spec): Promise<ExchangeConnectivityProbe> => {
      const def = probeById.get(spec.id);
      if (!def) {
        return {
          id: spec.id,
          name: spec.name,
          category: spec.category,
          region: spec.region,
          apolloParity: spec.apolloParity,
          supportsSpot: spec.supportsSpot,
          supportsFutures: spec.supportsFutures,
          requiresPassphrase: spec.requiresPassphrase,
          passphraseLabel: spec.passphraseLabel,
          authMethod: spec.authMethod,
          apiDocsUrl: spec.apiDocsUrl,
          privateVerifySupported: spec.privateVerifySupported,
          status: "DEGRADED",
          httpStatus: null,
          latencyMs: 0,
          samplePair: spec.publicTickerLabel,
          samplePrice: null,
          quoteCurrency: "USD",
          endpointHost: "unconfigured",
          note: "Probe definition missing",
        };
      }

      const host = (() => {
        try {
          return new URL(def.url).hostname;
        } catch {
          return def.url;
        }
      })();
      const t0 = Date.now();
      try {
        const res = await fetch(def.url, {
          method: def.method || "GET",
          headers: def.headers,
          body: def.body,
          signal: AbortSignal.timeout(5000),
        });
        const latencyMs = Date.now() - t0;
        if (res.status === 403 || res.status === 451) {
          return {
            id: spec.id,
            name: spec.name,
            category: spec.category,
            region: spec.region,
            apolloParity: spec.apolloParity,
            supportsSpot: spec.supportsSpot,
            supportsFutures: spec.supportsFutures,
            requiresPassphrase: spec.requiresPassphrase,
            passphraseLabel: spec.passphraseLabel,
            authMethod: spec.authMethod,
            apiDocsUrl: spec.apiDocsUrl,
            privateVerifySupported: spec.privateVerifySupported,
            status: "GEO_RESTRICTED",
            httpStatus: res.status,
            latencyMs,
            samplePair: spec.publicTickerLabel,
            samplePrice: null,
            quoteCurrency: def.quoteCurrency,
            endpointHost: host,
            note: `Edge HTTP ${res.status} (WAF/geo restriction on probe path)`,
          };
        }
        if (!res.ok) {
          return {
            id: spec.id,
            name: spec.name,
            category: spec.category,
            region: spec.region,
            apolloParity: spec.apolloParity,
            supportsSpot: spec.supportsSpot,
            supportsFutures: spec.supportsFutures,
            requiresPassphrase: spec.requiresPassphrase,
            passphraseLabel: spec.passphraseLabel,
            authMethod: spec.authMethod,
            apiDocsUrl: spec.apiDocsUrl,
            privateVerifySupported: spec.privateVerifySupported,
            status: "DEGRADED",
            httpStatus: res.status,
            latencyMs,
            samplePair: spec.publicTickerLabel,
            samplePrice: null,
            quoteCurrency: def.quoteCurrency,
            endpointHost: host,
            note: def.note || `HTTP ${res.status}`,
          };
        }
        const json = await res.json();
        const price = def.extractPrice(json);
        return {
          id: spec.id,
          name: spec.name,
          category: spec.category,
          region: spec.region,
          apolloParity: spec.apolloParity,
          supportsSpot: spec.supportsSpot,
          supportsFutures: spec.supportsFutures,
          requiresPassphrase: spec.requiresPassphrase,
          passphraseLabel: spec.passphraseLabel,
          authMethod: spec.authMethod,
          apiDocsUrl: spec.apiDocsUrl,
          privateVerifySupported: spec.privateVerifySupported,
          status: price && price > 0 ? "ONLINE" : "DEGRADED",
          httpStatus: res.status,
          latencyMs,
          samplePair: spec.publicTickerLabel,
          samplePrice: price && price > 0 ? roundN(price, price > 1000 ? 2 : 4) : null,
          quoteCurrency: def.quoteCurrency,
          endpointHost: host,
          note: def.note || null,
        };
      } catch (err) {
        return {
          id: spec.id,
          name: spec.name,
          category: spec.category,
          region: spec.region,
          apolloParity: spec.apolloParity,
          supportsSpot: spec.supportsSpot,
          supportsFutures: spec.supportsFutures,
          requiresPassphrase: spec.requiresPassphrase,
          passphraseLabel: spec.passphraseLabel,
          authMethod: spec.authMethod,
          apiDocsUrl: spec.apiDocsUrl,
          privateVerifySupported: spec.privateVerifySupported,
          status: "DEGRADED",
          httpStatus: null,
          latencyMs: Date.now() - t0,
          samplePair: spec.publicTickerLabel,
          samplePrice: null,
          quoteCurrency: def.quoteCurrency,
          endpointHost: host,
          note: err instanceof Error ? err.message.slice(0, 120) : "Request failed",
        };
      }
    })
  );

  const online = results.filter((r) => r.status === "ONLINE");
  return {
    checkedAt: new Date().toISOString(),
    totalVenues: results.length,
    onlineCount: online.length,
    degradedCount: results.filter((r) => r.status === "DEGRADED").length,
    geoRestrictedCount: results.filter((r) => r.status === "GEO_RESTRICTED").length,
    internationalOnline: online.filter((r) => r.category === "INTERNATIONAL_CEX").length,
    nationalIdOnline: online.filter((r) => r.category === "NATIONAL_ID_CEX").length,
    dexOnline: online.filter((r) => r.category === "GLOBAL_DEX_PERP" || r.category === "SOLANA_DEX").length,
    exchanges: results,
  };
}

export interface CredentialVerifyResult {
  verified: boolean;
  status: "VERIFIED_LIVE" | "KEY_REJECTED" | "PUBLIC_CONNECTED";
  balanceUsd: number | null;
  exchangeCode: string;
  message: string;
  latencyMs: number;
  endpointHost: string;
}

export async function verifyExchangeCredentialsLive(
  exchangeId: string,
  creds: { apiKey?: string; apiSecret?: string; passphrase?: string },
  authMode: "PUBLIC_LIVE_FEED" | "AUTHENTICATED_API_KEY",
  environment: "MAINNET" | "TESTNET" = "MAINNET"
): Promise<CredentialVerifyResult> {
  const isTestnet = environment === "TESTNET";
  const envTag = isTestnet ? " [TESTNET/DEMO]" : "";
  const spec = EXCHANGE_BY_ID.get(exchangeId);
  if (!spec) {
    return {
      verified: false,
      status: "KEY_REJECTED",
      balanceUsd: null,
      exchangeCode: "UNKNOWN_EXCHANGE",
      message: `Unsupported exchangeId: ${exchangeId}`,
      latencyMs: 0,
      endpointHost: "none",
    };
  }

  const apiKey = (creds.apiKey || "").trim();
  const apiSecret = (creds.apiSecret || "").trim();
  const passphrase = (creds.passphrase || "").trim();

  // Safety guard: never accept private keys, seed phrases, or mnemonics
  if (
    looksLikePrivateKeyOrMnemonic(apiKey) ||
    looksLikePrivateKeyOrMnemonic(apiSecret) ||
    looksLikePrivateKeyOrMnemonic(passphrase)
  ) {
    return {
      verified: false,
      status: "KEY_REJECTED",
      balanceUsd: null,
      exchangeCode: "SECRET_GUARD_BLOCK",
      message: "Rejected: private key or mnemonic seed phrase detected. Only exchange API keys or public wallet addresses are allowed.",
      latencyMs: 0,
      endpointHost: "local-guard",
    };
  }

  // Public live feed verification mode (zero private key needed)
  if (authMode === "PUBLIC_LIVE_FEED") {
    const def = PUBLIC_PROBES.find((p) => p.id === exchangeId);
    if (!def) {
      return {
        verified: false,
        status: "KEY_REJECTED",
        balanceUsd: null,
        exchangeCode: "NO_PROBE",
        message: "No public feed probe defined for this venue.",
        latencyMs: 0,
        endpointHost: "none",
      };
    }
    const host = new URL(def.url).hostname;
    const t0 = Date.now();
    try {
      const r = await fetch(def.url, {
        method: def.method || "GET",
        headers: def.headers,
        body: def.body,
        signal: AbortSignal.timeout(6000),
      });
      const ms = Date.now() - t0;
      if (!r.ok) {
        return {
          verified: false,
          status: "KEY_REJECTED",
          balanceUsd: null,
          exchangeCode: `HTTP_${r.status}`,
          message: `Public feed probe returned HTTP ${r.status}.`,
          latencyMs: ms,
          endpointHost: host,
        };
      }
      const json = await r.json();
      const px = def.extractPrice(json);
      return {
        verified: true,
        status: "PUBLIC_CONNECTED",
        balanceUsd: null,
        exchangeCode: "OK",
        message: px ? `Public feed connected (${spec.publicTickerLabel} = ${px} ${def.quoteCurrency}).` : "Public endpoint reachable.",
        latencyMs: ms,
        endpointHost: host,
      };
    } catch (err) {
      return {
        verified: false,
        status: "KEY_REJECTED",
        balanceUsd: null,
        exchangeCode: "NETWORK_ERROR",
        message: err instanceof Error ? err.message : "Network probe failed",
        latencyMs: Date.now() - t0,
        endpointHost: host,
      };
    }
  }

  // Authenticated private verification mode
  if (!apiKey) {
    return {
      verified: false,
      status: "KEY_REJECTED",
      balanceUsd: null,
      exchangeCode: "MISSING_KEY",
      message: `${spec.keyLabel} is required.`,
      latencyMs: 0,
      endpointHost: "validation",
    };
  }
  if (spec.secretRequired && !apiSecret) {
    return {
      verified: false,
      status: "KEY_REJECTED",
      balanceUsd: null,
      exchangeCode: "MISSING_SECRET",
      message: "API Secret is required for HMAC signature authentication.",
      latencyMs: 0,
      endpointHost: "validation",
    };
  }
  if (spec.requiresPassphrase && !passphrase) {
    return {
      verified: false,
      status: "KEY_REJECTED",
      balanceUsd: null,
      exchangeCode: "MISSING_PASSPHRASE",
      message: `${spec.passphraseLabel || "API Passphrase"} is required for ${spec.name}.`,
      latencyMs: 0,
      endpointHost: "validation",
    };
  }

  const t0 = Date.now();
  try {
    switch (exchangeId) {
      case "binance": {
        const host = isTestnet ? "testnet.binance.vision" : "api.binance.com";
        const ts = Date.now();
        const qs = `timestamp=${ts}&recvWindow=5000`;
        const sig = await hmacHex("SHA-256", apiSecret, qs);
        const r = await fetch(`https://${host}/api/v3/account?${qs}&signature=${sig}`, {
          headers: { "X-MBX-APIKEY": apiKey },
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { code?: number; msg?: string; balances?: Array<{ asset: string; free: string }> };
        if (r.ok && Array.isArray(body.balances)) {
          const usdt = Number(body.balances.find((b) => b.asset === "USDT")?.free || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(usdt, 2), exchangeCode: "OK", message: `Binance${envTag} signed account verified (${body.balances.length} asset slots).`, latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: String(body.code ?? r.status), message: body.msg || `Binance${envTag} rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "okx": {
        const host = "www.okx.com";
        const path = "/api/v5/account/balance";
        const ts = new Date().toISOString();
        const sig = await hmacBase64("SHA-256", apiSecret, `${ts}GET${path}`);
        const okxHeaders: Record<string, string> = {
          "OK-ACCESS-KEY": apiKey,
          "OK-ACCESS-SIGN": sig,
          "OK-ACCESS-TIMESTAMP": ts,
          "OK-ACCESS-PASSPHRASE": passphrase,
        };
        if (isTestnet) okxHeaders["x-simulated-trading"] = "1";
        const r = await fetch(`https://${host}${path}`, {
          headers: okxHeaders,
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { code?: string; msg?: string; data?: Array<{ totalEq?: string }> };
        if (r.ok && body.code === "0") {
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(Number(body.data?.[0]?.totalEq || 0), 2), exchangeCode: "0", message: `OKX v5${envTag} account verified live.`, latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: body.code || String(r.status), message: body.msg || `OKX${envTag} rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "bybit": {
        const host = isTestnet ? "api-demo.bybit.com" : "api.bybit.com";
        const ts = String(Date.now());
        const recv = "5000";
        const qs = "accountType=UNIFIED";
        const sig = await hmacHex("SHA-256", apiSecret, `${ts}${apiKey}${recv}${qs}`);
        const r = await fetch(`https://${host}/v5/account/wallet-balance?${qs}`, {
          headers: { "X-BAPI-API-KEY": apiKey, "X-BAPI-SIGN": sig, "X-BAPI-TIMESTAMP": ts, "X-BAPI-RECV-WINDOW": recv },
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { retCode?: number; retMsg?: string; result?: { list?: Array<{ totalEquity?: string }> } };
        if (r.ok && body.retCode === 0) {
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(Number(body.result?.list?.[0]?.totalEquity || 0), 2), exchangeCode: "0", message: `Bybit v5${envTag} Unified wallet verified live.`, latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: String(body.retCode ?? r.status), message: body.retMsg || `Bybit${envTag} rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "bitget": {
        const host = "api.bitget.com";
        const path = "/api/v2/spot/account/assets";
        const ts = String(Date.now());
        const sig = await hmacBase64("SHA-256", apiSecret, `${ts}GET${path}`);
        const bgHeaders: Record<string, string> = {
          "ACCESS-KEY": apiKey,
          "ACCESS-SIGN": sig,
          "ACCESS-TIMESTAMP": ts,
          "ACCESS-PASSPHRASE": passphrase,
        };
        if (isTestnet) bgHeaders.paptrading = "1";
        const r = await fetch(`https://${host}${path}`, {
          headers: bgHeaders,
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { code?: string; msg?: string; data?: Array<{ coin?: string; available?: string }> };
        if (r.ok && body.code === "00000") {
          const usdt = Number(body.data?.find((a) => a.coin === "USDT")?.available || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(usdt, 2), exchangeCode: "00000", message: `Bitget v2${envTag} spot assets verified live.`, latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: body.code || String(r.status), message: body.msg || `Bitget${envTag} rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "gateio": {
        const host = isTestnet ? "fx-api-testnet.gateio.ws" : "api.gateio.ws";
        const path = "/api/v4/spot/accounts";
        const ts = String(Math.floor(Date.now() / 1000));
        const bodyHash = await sha256HexStr("");
        const sig = await hmacHex("SHA-512", apiSecret, `GET\n${path}\n\n${bodyHash}\n${ts}`);
        const r = await fetch(`https://${host}${path}`, {
          headers: { KEY: apiKey, Timestamp: ts, SIGN: sig, Accept: "application/json" },
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as Array<{ currency?: string; available?: string }> | { label?: string; message?: string };
        if (r.ok && Array.isArray(body)) {
          const usdt = Number(body.find((a) => a.currency === "USDT")?.available || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(usdt, 2), exchangeCode: "OK", message: `Gate.io v4${envTag} spot accounts verified live.`, latencyMs: Date.now() - t0, endpointHost: host };
        }
        const err = body as { label?: string; message?: string };
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: err.label || String(r.status), message: err.message || `Gate.io${envTag} rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "kucoin": {
        const host = "api.kucoin.com";
        const path = "/api/v1/accounts";
        const ts = String(Date.now());
        const sig = await hmacBase64("SHA-256", apiSecret, `${ts}GET${path}`);
        const ppSig = await hmacBase64("SHA-256", apiSecret, passphrase);
        const r = await fetch(`https://${host}${path}`, {
          headers: { "KC-API-KEY": apiKey, "KC-API-SIGN": sig, "KC-API-TIMESTAMP": ts, "KC-API-PASSPHRASE": ppSig, "KC-API-KEY-VERSION": "2" },
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { code?: string; msg?: string; data?: Array<{ currency?: string; balance?: string }> };
        if (r.ok && body.code === "200000") {
          const usdt = Number(body.data?.filter((a) => a.currency === "USDT").reduce((s, a) => s + Number(a.balance || 0), 0) || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(usdt, 2), exchangeCode: "200000", message: "KuCoin v2 accounts verified live.", latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: body.code || String(r.status), message: body.msg || `KuCoin rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "htx": {
        const host = "api.huobi.pro";
        const path = "/v1/account/accounts";
        const ts = new Date().toISOString().replace(/\.\d+Z$/, "");
        const params = new URLSearchParams({
          AccessKeyId: apiKey,
          SignatureMethod: "HmacSHA256",
          SignatureVersion: "2",
          Timestamp: ts,
        });
        const sorted = Array.from(params.entries()).sort(([a], [b]) => a.localeCompare(b));
        const qs = sorted.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
        const sig = await hmacBase64("SHA-256", apiSecret, `GET\n${host}\n${path}\n${qs}`);
        const r = await fetch(`https://${host}${path}?${qs}&Signature=${encodeURIComponent(sig)}`, {
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { status?: string; "err-code"?: string; "err-msg"?: string; data?: unknown[] };
        if (r.ok && body.status === "ok") {
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: null, exchangeCode: "ok", message: `HTX account verified (${body.data?.length ?? 0} sub-accounts).`, latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: body["err-code"] || String(r.status), message: body["err-msg"] || `HTX rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "bingx": {
        const host = "open-api.bingx.com";
        const path = "/openApi/spot/v1/account/balance";
        const qs = `timestamp=${Date.now()}`;
        const sig = await hmacHex("SHA-256", apiSecret, qs);
        const r = await fetch(`https://${host}${path}?${qs}&signature=${sig}`, {
          headers: { "X-BX-APIKEY": apiKey },
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { code?: number; msg?: string; data?: { balances?: Array<{ asset?: string; free?: string }> } };
        if (r.ok && body.code === 0) {
          const usdt = Number(body.data?.balances?.find((b) => b.asset === "USDT")?.free || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(usdt, 2), exchangeCode: "0", message: "BingX spot balance verified live.", latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: String(body.code ?? r.status), message: body.msg || `BingX rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "bitmart": {
        const host = "api-cloud.bitmart.com";
        const ts = String(Date.now());
        const sig = await hmacHex("SHA-256", apiSecret, `${ts}#${passphrase}#`);
        const r = await fetch(`https://${host}/spot/v1/wallet`, {
          headers: { "X-BM-KEY": apiKey, "X-BM-SIGN": sig, "X-BM-TIMESTAMP": ts },
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { code?: number; message?: string; data?: { wallet?: Array<{ currency?: string; available?: string }> } };
        if (r.ok && body.code === 1000) {
          const usdt = Number(body.data?.wallet?.find((w) => w.currency === "USDT")?.available || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(usdt, 2), exchangeCode: "1000", message: "BitMart spot wallet verified live.", latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: String(body.code ?? r.status), message: body.message || `BitMart rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "mexc": {
        const host = "api.mexc.com";
        const qs = `timestamp=${Date.now()}&recvWindow=5000`;
        const sig = await hmacHex("SHA-256", apiSecret, qs);
        const r = await fetch(`https://${host}/api/v3/account?${qs}&signature=${sig}`, {
          headers: { "X-MEXC-APIKEY": apiKey },
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { code?: number; msg?: string; balances?: Array<{ asset?: string; free?: string }> };
        if (r.ok && Array.isArray(body.balances)) {
          const usdt = Number(body.balances.find((b) => b.asset === "USDT")?.free || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(usdt, 2), exchangeCode: "OK", message: "MEXC v3 spot account verified live.", latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: String(body.code ?? r.status), message: body.msg || `MEXC rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "kraken": {
        const host = "api.kraken.com";
        const path = "/0/private/Balance";
        const nonce = String(Date.now());
        const postData = `nonce=${nonce}`;
        const sha = await sha256Raw(encoder.encode(nonce + postData));
        const pathBytes = encoder.encode(path);
        const msg = new Uint8Array(pathBytes.length + sha.length);
        msg.set(pathBytes);
        msg.set(sha, pathBytes.length);
        let keyBytes: Uint8Array;
        try {
          keyBytes = base64ToBytes(apiSecret);
        } catch {
          return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: "INVALID_SECRET_B64", message: "Kraken API Secret must be valid Base64.", latencyMs: Date.now() - t0, endpointHost: host };
        }
        const sigRaw = await hmacRaw("SHA-512", keyBytes, msg);
        const r = await fetch(`https://${host}${path}`, {
          method: "POST",
          headers: {
            "API-Key": apiKey,
            "API-Sign": bytesToBase64(sigRaw),
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: postData,
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { error?: string[]; result?: Record<string, string> };
        if (r.ok && Array.isArray(body.error) && body.error.length === 0) {
          const usd = Number(body.result?.ZUSD || body.result?.USDT || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(usd, 2), exchangeCode: "OK", message: "Kraken private balance verified live.", latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: "KRAKEN_ERROR", message: (body.error || []).join("; ") || `Kraken rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "indodax": {
        const host = "indodax.com";
        const bodyStr = `method=getInfo&nonce=${Date.now()}`;
        const sig = await hmacHex("SHA-512", apiSecret, bodyStr);
        const r = await fetch(`https://${host}/tapi`, {
          method: "POST",
          headers: {
            Key: apiKey,
            Sign: sig,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: bodyStr,
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { success?: number; error?: string; error_code?: string; return?: { balance?: { idr?: string; usdt?: string } } };
        if (r.ok && body.success === 1) {
          const idr = Number(body.return?.balance?.idr || 0);
          const usdt = Number(body.return?.balance?.usdt || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(usdt + idr / 16000, 2), exchangeCode: "OK", message: `Indodax TAPI verified (IDR ${idr.toLocaleString("en-US")}, USDT ${usdt}).`, latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: body.error_code || String(r.status), message: body.error || `Indodax rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "tokocrypto": {
        const host = "www.tokocrypto.com";
        const qs = `timestamp=${Date.now()}&recvWindow=5000`;
        const sig = await hmacHex("SHA-256", apiSecret, qs);
        const r = await fetch(`https://${host}/open/v1/account/spot?${qs}&signature=${sig}`, {
          headers: { "X-MBX-APIKEY": apiKey },
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { code?: number; msg?: string; data?: { accountAssets?: Array<{ asset?: string; free?: string }> } };
        if (r.ok && body.code === 0) {
          const usdt = Number(body.data?.accountAssets?.find((a) => a.asset === "USDT")?.free || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(usdt, 2), exchangeCode: "0", message: "Tokocrypto spot account verified live.", latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: String(body.code ?? r.status), message: body.msg || `Tokocrypto rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "pintu_pro": {
        const host = "api.pintu.pro";
        const ts = String(Math.floor(Date.now() / 1000));
        const sig = await hmacHex("SHA-256", apiSecret, `${ts}GET/v1/account/balances`);
        const r = await fetch(`https://${host}/v1/account/balances`, {
          headers: { "X-API-KEY": apiKey, "X-TIMESTAMP": ts, "X-SIGNATURE": sig },
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { code?: string | number; message?: string };
        if (r.ok && (body.code === 0 || body.code === "0" || body.code === "SUCCESS")) {
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: null, exchangeCode: "OK", message: "Pintu Pro account verified live.", latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: String(body.code ?? r.status), message: body.message || `Pintu Pro rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "bittime": {
        const host = "api.bittime.com";
        const qs = `timestamp=${Date.now()}`;
        const sig = await hmacHex("SHA-256", apiSecret, qs);
        const r = await fetch(`https://${host}/api/v1/account?${qs}&signature=${sig}`, {
          headers: { "X-BT-APIKEY": apiKey },
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { code?: number; msg?: string };
        if (r.ok && body.code === 0) {
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: null, exchangeCode: "0", message: "Bittime account verified live.", latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: String(body.code ?? r.status), message: body.msg || `Bittime rejected HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "hyperliquid": {
        const host = isTestnet ? "api.hyperliquid-testnet.xyz" : "api.hyperliquid.xyz";
        if (!/^0x[0-9a-fA-F]{40}$/.test(apiKey)) {
          return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: "INVALID_EVM_ADDRESS", message: "Enter a valid public 0x EVM wallet address (42 chars).", latencyMs: 0, endpointHost: host };
        }
        const r = await fetch(`https://${host}/info`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ type: "clearinghouseState", user: apiKey }),
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { marginSummary?: { accountValue?: string } };
        if (r.ok && body.marginSummary) {
          const val = Number(body.marginSummary.accountValue || 0);
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: roundN(val, 2), exchangeCode: "OK", message: `Hyperliquid${envTag} wallet verified (account value $${roundN(val, 2)}).`, latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: `HTTP_${r.status}`, message: `Hyperliquid${envTag} returned HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      case "jupiter_dex":
      case "meteora_dlmm":
      case "raydium_orca": {
        const host = isTestnet ? "api.devnet.solana.com" : "api.mainnet-beta.solana.com";
        if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(apiKey)) {
          return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: "INVALID_SOL_ADDRESS", message: "Enter a valid public Solana base58 address (32-44 chars).", latencyMs: 0, endpointHost: host };
        }
        const r = await fetch(`https://${host}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBalance", params: [apiKey] }),
          signal: AbortSignal.timeout(7000),
        });
        const body = (await r.json().catch(() => ({}))) as { result?: { value?: number }; error?: { message?: string } };
        if (r.ok && body.result && typeof body.result.value === "number") {
          const sol = body.result.value / 1e9;
          return { verified: true, status: "VERIFIED_LIVE", balanceUsd: null, exchangeCode: "OK", message: `Solana${envTag} public wallet verified (${roundN(sol, 4)} SOL on ${isTestnet ? "devnet" : "mainnet"}).`, latencyMs: Date.now() - t0, endpointHost: host };
        }
        return { verified: false, status: "KEY_REJECTED", balanceUsd: null, exchangeCode: "RPC_ERROR", message: body.error?.message || `Solana${envTag} RPC HTTP ${r.status}`, latencyMs: Date.now() - t0, endpointHost: host };
      }

      default: {
        // Venues without open self-serve private REST probe: verify public endpoint & report honestly
        const pub = await verifyExchangeCredentialsLive(exchangeId, {}, "PUBLIC_LIVE_FEED");
        return {
          verified: false,
          status: "KEY_REJECTED",
          balanceUsd: null,
          exchangeCode: "PRIVATE_PROBE_UNSUPPORTED",
          message: `${spec.name} private balance verification requires official institutional/OAuth bridge. Use "Public Market Sync (Paper Execution)" mode to connect now. (${pub.message})`,
          latencyMs: pub.latencyMs,
          endpointHost: pub.endpointHost,
        };
      }
    }
  } catch (err) {
    return {
      verified: false,
      status: "KEY_REJECTED",
      balanceUsd: null,
      exchangeCode: "NETWORK_ERROR",
      message: err instanceof Error ? err.message : "Live verification failed",
      latencyMs: Date.now() - t0,
      endpointHost: exchangeId,
    };
  }
}

export interface DexRoutePreviewItem {
  pair: string;
  outAmountUi: number;
  effectivePrice: number;
  priceImpactPct: number;
  routeLabels: string[];
  latencyMs: number;
  status: "LIVE" | "ERROR";
}

export interface DexRoutePreviewReport {
  checkedAt: string;
  quotes: DexRoutePreviewItem[];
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

export async function previewDexRouteLive(): Promise<DexRoutePreviewReport> {
  const jupSpecs = [
    {
      pair: "SOL -> USDC",
      inMint: "So11111111111111111111111111111111111111112",
      outMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      inDec: 9,
      outDec: 6,
    },
    {
      pair: "SOL -> JitoSOL",
      inMint: "So11111111111111111111111111111111111111112",
      outMint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
      inDec: 9,
      outDec: 9,
    },
    {
      pair: "SOL -> NVDAx",
      inMint: "So11111111111111111111111111111111111111112",
      outMint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
      inDec: 9,
      outDec: 8,
    },
  ];

  const quotes: DexRoutePreviewItem[] = [];
  let meteoraPool: DexRoutePreviewReport["meteoraPool"] = null;
  let solanaDevnet: DexRoutePreviewReport["solanaDevnet"] = {
    rpcHost: "api.devnet.solana.com",
    slot: null,
    latencyMs: 0,
    status: "ERROR",
  };

  await Promise.allSettled([
    ...jupSpecs.map(async (spec) => {
      const t0 = Date.now();
      try {
        const rawAmt = 10 ** spec.inDec;
        const r = await fetch(
          `https://lite-api.jup.ag/swap/v1/quote?inputMint=${spec.inMint}&outputMint=${spec.outMint}&amount=${rawAmt}&slippageBps=50`,
          { signal: AbortSignal.timeout(5000) }
        );
        const ms = Date.now() - t0;
        if (!r.ok) {
          quotes.push({ pair: spec.pair, outAmountUi: 0, effectivePrice: 0, priceImpactPct: 0, routeLabels: [], latencyMs: ms, status: "ERROR" });
          return;
        }
        const json = (await r.json()) as {
          outAmount?: string;
          priceImpactPct?: string;
          routePlan?: Array<{ swapInfo?: { label?: string } }>;
        };
        const outUi = Number(json.outAmount || 0) / 10 ** spec.outDec;
        const labels = Array.from(
          new Set((json.routePlan || []).map((x) => x.swapInfo?.label).filter((x): x is string => Boolean(x)))
        );
        quotes.push({
          pair: spec.pair,
          outAmountUi: roundN(outUi, 6),
          effectivePrice: roundN(outUi, 6),
          priceImpactPct: roundN(Number(json.priceImpactPct || 0) * 100, 4),
          routeLabels: labels,
          latencyMs: ms,
          status: outUi > 0 ? "LIVE" : "ERROR",
        });
      } catch {
        quotes.push({ pair: spec.pair, outAmountUi: 0, effectivePrice: 0, priceImpactPct: 0, routeLabels: [], latencyMs: Date.now() - t0, status: "ERROR" });
      }
    }),
    (async () => {
      const r = await fetch("https://dlmm.datapi.meteora.ag/pools?page=1&page_size=1&query=SOL-USDC", {
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) return;
      const json = (await r.json()) as { data?: Array<Record<string, unknown>> };
      const p = json.data?.[0];
      if (!p) return;
      const cfg = (p.pool_config || {}) as Record<string, unknown>;
      meteoraPool = {
        pair: String(p.name || "SOL-USDC"),
        price: roundN(Number(p.current_price || 0), 4),
        tvlUsd: roundN(Number(p.tvl || 0), 2),
        aprPct: roundN(Number(p.apr || 0) * 100, 2),
        feeBps: roundN(Number(cfg.base_fee_pct || 0) * 100, 2),
      };
    })(),
    (async () => {
      const urls = ["https://api.devnet.solana.com", "https://solana-devnet.rpc.publicnode.com"];
      for (const u of urls) {
        const t0 = Date.now();
        try {
          const r = await fetch(u, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot" }),
            signal: AbortSignal.timeout(4500),
          });
          if (!r.ok) continue;
          const j = (await r.json()) as { result?: number };
          if (typeof j.result === "number") {
            solanaDevnet = {
              rpcHost: new URL(u).hostname,
              slot: j.result,
              latencyMs: Date.now() - t0,
              status: "ONLINE",
            };
            return;
          }
        } catch {
          // try fallback
        }
      }
    })(),
  ]);

  return {
    checkedAt: new Date().toISOString(),
    quotes,
    meteoraPool,
    solanaDevnet,
  };
}
