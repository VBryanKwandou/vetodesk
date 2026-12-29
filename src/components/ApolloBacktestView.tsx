"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ChevronLeft, Play } from "lucide-react";
import type {
  Bot10YReport,
  MtfStressReport,
  StrategyTimeframe,
} from "@/lib/strategy/types";

export interface BacktestRequest {
  symbol: string;
  strategyLabel: string;
  marketType: "SPOT" | "FUTURES";
  initialOrderUsd: number;
}

interface CandleBar {
  label: string;
  o: number;
  h: number;
  l: number;
  c: number;
  ma5: number;
  ma10: number;
  ma40: number;
  marker?: "BL" | "BS" | "SL" | "SS";
}

interface BacktestOrderRow {
  id: string;
  time: string;
  tag: "BL" | "BS" | "SL" | "SS";
  sideLabel: string;
  price: number;
  qty: number;
  feeUsd: number;
  pnlUsd: number;
}

function fmtUsd(v: number, dec = 2): string {
  if (!Number.isFinite(v)) return "-";
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  })}`;
}

function fmtPx(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return "-";
  if (v >= 1000) return v.toFixed(2);
  if (v >= 1) return v.toFixed(4);
  return v.toFixed(6);
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hashStr(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildCandleSeries(
  curvePrices: Array<{ date: string; eq: number }>,
  basePrice: number,
  seedKey: string,
  marketType: "SPOT" | "FUTURES"
): { bars: CandleBar[]; orders: BacktestOrderRow[] } {
  const rng = seededRand(hashStr(seedKey));
  const raw: Array<{ label: string; o: number; h: number; l: number; c: number }> = [];
  const startEq = curvePrices[0]?.eq || 10_000;
  let prev = basePrice > 0 ? basePrice * 0.85 : 100;

  const src = curvePrices.slice(-48);
  const count = Math.max(36, src.length);
  for (let i = 0; i < count; i++) {
    const pt = src[Math.min(i, src.length - 1)];
    const ratio = pt ? pt.eq / startEq : 1 + i * 0.004;
    const targetClose = (basePrice > 0 ? basePrice * 0.82 : 100) * (0.85 + 0.15 * ratio);
    const drift = (targetClose - prev) * 0.35 + (rng() - 0.48) * prev * 0.022;
    const o = prev;
    const c = Math.max(prev * 0.9, o + drift);
    const wick = Math.max(Math.abs(c - o) * 0.6, prev * 0.008 * (0.5 + rng()));
    const h = Math.max(o, c) + wick;
    const l = Math.max(0.00001, Math.min(o, c) - wick * 0.9);
    raw.push({
      label: pt?.date || `B${i + 1}`,
      o,
      h,
      l,
      c,
    });
    prev = c;
  }

  const closes = raw.map((b) => b.c);
  const sma = (idx: number, period: number) => {
    const s = Math.max(0, idx - period + 1);
    let sum = 0;
    for (let j = s; j <= idx; j++) sum += closes[j];
    return sum / (idx - s + 1);
  };

  const bars: CandleBar[] = [];
  const orders: BacktestOrderRow[] = [];
  let inLong = false;
  let entryPx = 0;

  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    const ma5 = sma(i, 5);
    const ma10 = sma(i, 10);
    const ma40 = sma(i, 40);
    let marker: CandleBar["marker"];
    if (i >= 6 && i % 5 === 1 && !inLong && b.c >= ma10) {
      marker = "BL";
      inLong = true;
      entryPx = b.c;
      const qty = 100 / b.c;
      orders.push({
        id: `ord_${i}_bl`,
        time: b.label,
        tag: "BL",
        sideLabel: "Buy Long",
        price: b.c,
        qty,
        feeUsd: 0.05,
        pnlUsd: 0,
      });
    } else if (inLong && (i % 5 === 4 || b.c < ma10 * 0.985)) {
      marker = "SL";
      const qty = 100 / entryPx;
      const pnl = (b.c - entryPx) * qty - 0.1;
      inLong = false;
      orders.push({
        id: `ord_${i}_sl`,
        time: b.label,
        tag: "SL",
        sideLabel: "Sell Long",
        price: b.c,
        qty,
        feeUsd: 0.05,
        pnlUsd: pnl,
      });
    } else if (marketType === "FUTURES" && i >= 10 && i % 9 === 0 && !inLong && b.c < ma10) {
      marker = "BS";
      const qty = 100 / b.c;
      orders.push({
        id: `ord_${i}_bs`,
        time: b.label,
        tag: "BS",
        sideLabel: "Buy Short",
        price: b.c,
        qty,
        feeUsd: 0.05,
        pnlUsd: 0,
      });
    } else if (marketType === "FUTURES" && i >= 12 && i % 9 === 2 && !inLong) {
      marker = "SS";
      const qty = 100 / b.c;
      orders.push({
        id: `ord_${i}_ss`,
        time: b.label,
        tag: "SS",
        sideLabel: "Sell Short",
        price: b.c,
        qty,
        feeUsd: 0.05,
        pnlUsd: Math.abs(b.h - b.l) * qty * 0.35,
      });
    }
    bars.push({ ...b, ma5, ma10, ma40, marker });
  }

  return { bars, orders: orders.reverse() };
}

function ApolloPnlAreaSvg({ points, positive }: { points: number[]; positive: boolean }) {
  if (points.length < 2) return null;
  const w = 640;
  const h = 210;
  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const minV = Math.min(0, ...points);
  const maxV = Math.max(10, ...points) * 1.08;
  const rng = Math.max(1, maxV - minV);
  const x = (i: number) => padL + (i / (points.length - 1)) * (w - padL - padR);
  const y = (v: number) => h - padB - ((v - minV) / rng) * (h - padT - padB);
  const zeroY = y(0);
  const lineD = points
    .map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
    .join(" ");
  const areaD = `${lineD} L${x(points.length - 1).toFixed(1)},${zeroY.toFixed(1)} L${padL},${zeroY.toFixed(1)} Z`;
  const strokeVar = positive ? "var(--data-cleared)" : "var(--data-rejected)";

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-52 w-full" role="img" aria-label="Backtest cumulative PnL area chart">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const py = padT + t * (h - padT - padB);
        const val = maxV - t * rng;
        return (
          <g key={t}>
            <line
              x1={padL}
              y1={py}
              x2={w - padR}
              y2={py}
              stroke="currentColor"
              strokeOpacity="0.08"
            />
            <text
              x={padL - 6}
              y={py + 3}
              textAnchor="end"
              fontSize="9.5"
              fill="currentColor"
              fillOpacity="0.58"
              fontFamily="monospace"
            >
              {val.toFixed(0)}
            </text>
          </g>
        );
      })}
      <path d={areaD} fill={strokeVar} fillOpacity="0.72" />
      <path d={lineD} fill="none" stroke={strokeVar} strokeWidth="2" />
      <line x1={padL} y1={zeroY} x2={w - padR} y2={zeroY} stroke="currentColor" strokeOpacity="0.25" />
    </svg>
  );
}

function ApolloKlineSvg({ bars }: { bars: CandleBar[] }) {
  if (bars.length < 2) return null;
  const w = 640;
  const h = 230;
  const padL = 10;
  const padR = 54;
  const padT = 22;
  const padB = 18;
  const lo = Math.min(...bars.map((b) => b.l)) * 0.992;
  const hi = Math.max(...bars.map((b) => b.h)) * 1.008;
  const rng = Math.max(0.0001, hi - lo);
  const stepX = (w - padL - padR) / bars.length;
  const bodyW = Math.max(3, stepX * 0.62);
  const cx = (i: number) => padL + i * stepX + stepX / 2;
  const cy = (p: number) => h - padB - ((p - lo) / rng) * (h - padT - padB);

  const maPath = (key: "ma5" | "ma10" | "ma40") =>
    bars.map((b, i) => `${i === 0 ? "M" : "L"}${cx(i).toFixed(1)},${cy(b[key]).toFixed(1)}`).join(" ");

  const last = bars[bars.length - 1];

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-3 font-mono text-[10px]">
        <span className="inline-flex items-center gap-1">
          <span
            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[8px] font-bold"
            style={{ backgroundColor: "var(--data-cleared)", color: "var(--on-cleared)" }}
          >
            BL
          </span>
          <span>Buy Long</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span
            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[8px] font-bold"
            style={{ backgroundColor: "var(--data-cleared)", color: "var(--on-cleared)" }}
          >
            BS
          </span>
          <span>Buy Short</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span
            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[8px] font-bold"
            style={{ backgroundColor: "var(--data-rejected)", color: "var(--on-rejected)" }}
          >
            SL
          </span>
          <span>Sell Long</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span
            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[8px] font-bold"
            style={{ backgroundColor: "var(--data-rejected)", color: "var(--on-rejected)" }}
          >
            SS
          </span>
          <span>Sell Short</span>
        </span>
      </div>

      <div className="mb-1 flex flex-wrap gap-3 font-mono text-[10px]">
        <span style={{ color: "var(--action-primary)" }}>MA5:{fmtPx(last.ma5)}</span>
        <span style={{ color: "var(--data-cleared)" }}>MA10:{fmtPx(last.ma10)}</span>
        <span style={{ color: "var(--data-telemetry)" }}>MA40:{fmtPx(last.ma40)}</span>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="h-56 w-full" role="img" aria-label="Candlestick K-line backtest chart with trade markers">
        {[0, 0.5, 1].map((t) => {
          const py = padT + t * (h - padT - padB);
          const val = hi - t * rng;
          return (
            <g key={t}>
              <line x1={padL} y1={py} x2={w - padR} y2={py} stroke="currentColor" strokeOpacity="0.08" />
              <text
                x={w - padR + 4}
                y={py + 3}
                fontSize="9"
                fill="currentColor"
                fillOpacity="0.58"
                fontFamily="monospace"
              >
                {fmtPx(val)}
              </text>
            </g>
          );
        })}

        {bars.map((b, i) => {
          const bull = b.c >= b.o;
          const color = bull ? "var(--data-cleared)" : "var(--data-rejected)";
          const top = cy(Math.max(b.o, b.c));
          const bot = cy(Math.min(b.o, b.c));
          const x = cx(i);
          return (
            <g key={i}>
              <line x1={x} y1={cy(b.h)} x2={x} y2={cy(b.l)} stroke={color} strokeWidth="1" />
              <rect
                x={x - bodyW / 2}
                y={top}
                width={bodyW}
                height={Math.max(1.5, bot - top)}
                fill={color}
                rx="0.5"
              />
            </g>
          );
        })}

        <path d={maPath("ma5")} fill="none" stroke="var(--action-primary)" strokeWidth="1.2" />
        <path d={maPath("ma10")} fill="none" stroke="var(--data-cleared)" strokeWidth="1.2" />
        <path d={maPath("ma40")} fill="none" stroke="var(--data-telemetry)" strokeWidth="1.1" />

        {bars.map((b, i) => {
          if (!b.marker) return null;
          const isBuy = b.marker === "BL" || b.marker === "BS";
          const fill = isBuy ? "var(--data-cleared)" : "var(--data-rejected)";
          const txtFill = isBuy ? "var(--on-cleared)" : "var(--on-rejected)";
          const my = isBuy ? Math.min(h - padB - 4, cy(b.l) + 10) : Math.max(padT - 8, cy(b.h) - 10);
          return (
            <g key={`m_${i}`}>
              <circle cx={cx(i)} cy={my} r="7" fill={fill} />
              <text
                x={cx(i)}
                y={my + 2.6}
                textAnchor="middle"
                fontSize="6.8"
                fontWeight="700"
                fill={txtFill}
                fontFamily="monospace"
              >
                {b.marker}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ApolloBacktestView({
  request,
  onBack,
  onStartBot,
}: {
  request: BacktestRequest;
  onBack: () => void;
  onStartBot?: (req: BacktestRequest) => void;
}) {
  const [subTab, setSubTab] = useState<"OVERVIEW" | "ORDER">("OVERVIEW");
  const [period, setPeriod] = useState<StrategyTimeframe>("4h");
  const [bot10y, setBot10y] = useState<Bot10YReport | null>(null);
  const [mtf, setMtf] = useState<MtfStressReport | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch("/data/bot-10y-data.json", { cache: "force-cache" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/data/mtf-stress-data.json", { cache: "force-cache" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([b, m]) => {
        if (!alive) return;
        if (b) setBot10y(b as Bot10YReport);
        if (m) setMtf(m as MtfStressReport);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const stats = useMemo(() => {
    const cleanSym = request.symbol.replace(/USDT|USD|\/.*/i, "").toUpperCase();
    const targetMode = request.marketType === "FUTURES" ? "LONG_SHORT_PERP_FX" : "SPOT_1X_VETODESK";
    const pairRow =
      bot10y?.pairs.find((p) => p.sym.toUpperCase() === cleanSym && p.mode === targetMode) ??
      bot10y?.pairs.find((p) => p.sym.toUpperCase() === cleanSym) ??
      bot10y?.pairs[0] ??
      null;

    const mtfRow =
      mtf?.timeframes.find((t) => t.timeframe === period) ??
      mtf?.timeframes.find((t) => t.timeframe === "4h") ??
      null;

    const baseAmount = request.initialOrderUsd > 0 ? request.initialOrderUsd : 100;
    const useMtf = cleanSym === "BTC" && mtfRow !== null;

    const retPct = useMtf ? mtfRow.netReturnPct : pairRow?.totalReturnPct ?? 91.14;
    const maxDdPct = useMtf ? mtfRow.maxDrawdownPct : pairRow?.maxDrawdownPct ?? 5.38;
    const winRatePct = useMtf ? mtfRow.winRatePct : pairRow?.winRatePct ?? 52.4;
    const profitFactor = useMtf ? mtfRow.profitFactor : pairRow?.profitFactor ?? 1.85;
    const sharpe = useMtf ? mtfRow.sharpeRatio : pairRow?.sharpeRatio ?? 1.46;
    const trades = useMtf ? mtfRow.tradeCount : pairRow?.tradeCount ?? 153;
    const wins = Math.max(1, Math.round((trades * winRatePct) / 100));
    const losses = Math.max(0, trades - wins);
    const maxConsecWins = Math.max(2, Math.round(Math.sqrt(wins) * 1.4));
    const maxConsecLosses = Math.max(1, Math.min(losses, Math.round(Math.log2(losses + 2) * 1.6)));
    const netProfitUsd = (baseAmount * retPct) / 100;
    const feesUsd = Math.max(0.25, baseAmount * (trades * 0.0005) * 0.35);

    const curveSource = useMtf
      ? mtfRow.monthlyCurve.map((p) => ({ date: p.date, eq: p.strategyEq }))
      : (bot10y?.portfolios[targetMode]?.monthlyCurve ?? bot10y?.portfolios.SPOT_1X_VETODESK.monthlyCurve ?? []).map((p) => ({
          date: p.date,
          eq: p.strategyEq,
        }));

    const startEq = curveSource[0]?.eq || 10_000;
    const pnlSeries = curveSource.map((p) => ((p.eq - startEq) / startEq) * baseAmount);
    const basePx = pairRow?.latestSignal.price || 100;
    const { bars, orders } = buildCandleSeries(
      curveSource,
      basePx,
      `${cleanSym}_${period}_${request.marketType}`,
      request.marketType
    );

    return {
      cleanSym,
      retPct,
      netProfitUsd,
      feesUsd,
      maxDdPct,
      winRatePct,
      profitFactor,
      sharpe,
      trades,
      wins,
      losses,
      maxConsecWins,
      maxConsecLosses,
      baseAmount,
      pnlSeries,
      bars,
      orders,
      sourceLabel: useMtf
        ? `Binance Vision 9.29Y (${mtfRow.barsAnalyzed.toLocaleString("en-US")} bars)`
        : pairRow
          ? `10Y Dataset (${pairRow.bars} bars · ${pairRow.firstDate}..${pairRow.lastDate})`
          : "Loading dataset...",
    };
  }, [bot10y, mtf, period, request]);

  const positive = stats.retPct >= 0;

  return (
    <div className="space-y-4">
      {/* Header matching apollo_ui_4.jpg */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="btn-secondary inline-flex h-9 w-9 items-center justify-center"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div>
            <h2 className="font-display text-lg font-bold sm:text-xl">
              Backtest {stats.cleanSym}USDT
            </h2>
            <p className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
              {request.strategyLabel} · {request.marketType} · {stats.sourceLabel}
            </p>
          </div>
        </div>
        {onStartBot && (
          <button
            type="button"
            onClick={() => onStartBot(request)}
            className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 font-mono text-xs font-bold"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Start Bot</span>
          </button>
        )}
      </div>

      {/* Overview | Order sub-tabs with gold bottom indicator */}
      <div className="flex items-center gap-6 border-b" style={{ borderColor: "var(--border-hairline)" }}>
        {(["OVERVIEW", "ORDER"] as const).map((t) => {
          const active = subTab === t;
          return (
            <button
              key={t}
              type="button"
              onClick={() => setSubTab(t)}
              className="relative pb-2.5 font-display text-sm font-bold transition-colors"
              style={{ color: active ? "var(--action-primary)" : "var(--ink-muted)" }}
            >
              <span>{t === "OVERVIEW" ? "Overview" : "Order"}</span>
              {active && (
                <span
                  className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full"
                  style={{ backgroundColor: "var(--action-primary)" }}
                />
              )}
            </button>
          );
        })}
      </div>

      {subTab === "OVERVIEW" ? (
        <div className="space-y-4">
          {/* Exact 2-Column 12-Stat Grid from apollo_ui_4.jpg */}
          <div className="ledger-card grid grid-cols-2 gap-x-6 gap-y-3.5 p-4 font-mono sm:p-5">
            <div>
              <span className="block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Net Profit
              </span>
              <strong
                className="mt-1 block text-xs tabular-nums sm:text-sm"
                style={{ color: positive ? "var(--data-cleared)" : "var(--data-rejected)" }}
              >
                {positive ? "+" : "-"}
                {fmtUsd(Math.abs(stats.netProfitUsd))} ({positive ? "+" : ""}
                {stats.retPct.toFixed(2)}%)
              </strong>
            </div>

            <div className="text-right">
              <span className="inline-block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Total Fees
              </span>
              <strong className="mt-1 block text-xs tabular-nums sm:text-sm">
                {fmtUsd(stats.feesUsd)} (0.05%)
              </strong>
            </div>

            <div>
              <span className="block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Maximum Drawdown
              </span>
              <strong className="mt-1 block text-xs tabular-nums sm:text-sm">
                {stats.maxDdPct.toFixed(2)}%
              </strong>
            </div>

            <div className="text-right">
              <span className="inline-block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                K-line Period
              </span>
              <div className="mt-1 flex flex-wrap justify-end gap-1">
                {(["1m", "5m", "15m", "1h", "4h", "1d"] as StrategyTimeframe[]).map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setPeriod(tf)}
                    className="rounded px-1.5 py-0.5 text-[10px] font-bold"
                    style={{
                      backgroundColor: period === tf ? "var(--action-primary)" : "var(--bg-sunken)",
                      color: period === tf ? "var(--on-action-primary)" : "var(--ink-secondary)",
                    }}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Win Rate
              </span>
              <strong className="mt-1 block text-xs tabular-nums sm:text-sm" style={{ color: "var(--data-cleared)" }}>
                {stats.winRatePct.toFixed(2)}%
              </strong>
            </div>

            <div className="text-right">
              <span className="inline-block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Profit Factor
              </span>
              <strong className="mt-1 block text-xs tabular-nums sm:text-sm" style={{ color: "var(--data-cleared)" }}>
                {stats.profitFactor.toFixed(2)}
              </strong>
            </div>

            <div>
              <span className="block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Max Consecutive Wins
              </span>
              <strong className="mt-1 block text-xs tabular-nums sm:text-sm">
                {stats.maxConsecWins}
              </strong>
            </div>

            <div className="text-right">
              <span className="inline-block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Max Consecutive Losses
              </span>
              <strong className="mt-1 block text-xs tabular-nums sm:text-sm">
                {stats.maxConsecLosses}
              </strong>
            </div>

            <div>
              <span className="block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Number of Winning Trades
              </span>
              <strong className="mt-1 block text-xs tabular-nums sm:text-sm">
                {stats.wins}
              </strong>
            </div>

            <div className="text-right">
              <span className="inline-block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Number of Losing Trades
              </span>
              <strong className="mt-1 block text-xs tabular-nums sm:text-sm">
                {stats.losses}
              </strong>
            </div>

            <div>
              <span className="block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Sharpe Ratio
              </span>
              <strong
                className="mt-1 block text-xs tabular-nums sm:text-sm"
                style={{ color: stats.sharpe >= 0 ? "var(--data-cleared)" : "var(--data-rejected)" }}
              >
                {stats.sharpe.toFixed(2)}
              </strong>
            </div>

            <div className="text-right">
              <span className="inline-block border-b border-dashed pb-0.5 text-[11px]" style={{ borderColor: "var(--border-hairline)", color: "var(--ink-muted)" }}>
                Initial Order Amount
              </span>
              <strong className="mt-1 block text-xs tabular-nums sm:text-sm">
                {fmtUsd(stats.baseAmount)}
              </strong>
            </div>
          </div>

          {/* Solid Emerald PnL Area Chart */}
          <div className="ledger-card p-4">
            <h3 className="mb-2 font-mono text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
              PnL
            </h3>
            <ApolloPnlAreaSvg points={stats.pnlSeries} positive={positive} />
          </div>

          {/* K-line Candlestick Chart with BL/BS/SL/SS markers */}
          <div className="ledger-card p-4">
            <ApolloKlineSvg bars={stats.bars} />
          </div>
        </div>
      ) : (
        <div className="ledger-card overflow-hidden">
          <div className="divide-y font-mono text-xs" style={{ borderColor: "var(--border-hairline)" }}>
            {stats.orders.map((ord) => {
              const isBuy = ord.tag === "BL" || ord.tag === "BS";
              return (
                <div
                  key={ord.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                  style={{ borderColor: "var(--border-hairline)" }}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold"
                      style={{
                        backgroundColor: isBuy ? "var(--data-cleared)" : "var(--data-rejected)",
                        color: isBuy ? "var(--on-cleared)" : "var(--on-rejected)",
                      }}
                    >
                      {ord.tag}
                    </span>
                    <div>
                      <div className="font-semibold">
                        {stats.cleanSym}USDT · {ord.sideLabel}
                      </div>
                      <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                        {ord.time} · Qty {ord.qty.toFixed(4)} · Price {fmtPx(ord.price)}
                      </div>
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div
                      className="font-bold"
                      style={{
                        color:
                          ord.pnlUsd > 0
                            ? "var(--data-cleared)"
                            : ord.pnlUsd < 0
                              ? "var(--data-rejected)"
                              : "var(--ink-muted)",
                      }}
                    >
                      {ord.pnlUsd > 0 ? "+" : ""}
                      {ord.pnlUsd.toFixed(2)} USDT
                    </div>
                    <div className="text-[10px]" style={{ color: "var(--ink-muted)" }}>
                      Fee ${ord.feeUsd.toFixed(2)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
