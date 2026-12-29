// Adversarial Defense & Macro-News Shield Guards (0% Vercel Compute)
// Deterministic, zero-lookahead guards shared by backtest-mtf-stress.mjs and live bot runtime.

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Detects intraday stop-hunt / liquidity sweeps (long wick piercing 20-bar extreme
 * and closing back inside range).
 * Returns: "BULL_SWEEP" | "BEAR_SWEEP" | null
 */
export function detectLiquiditySweep(o, h, l, c, rollingLow20, rollingHigh20, atr) {
  if (!(o > 0 && h >= l && c > 0 && atr > 0)) return null;
  const body = Math.abs(c - o);
  const wickFloor = Math.max(body, atr * 0.15);
  const lowerWick = Math.min(o, c) - l;
  const upperWick = h - Math.max(o, c);

  if (Number.isFinite(rollingLow20) && l < rollingLow20 && c > rollingLow20 && lowerWick > 2.0 * wickFloor) {
    return "BULL_SWEEP";
  }
  if (Number.isFinite(rollingHigh20) && h > rollingHigh20 && c < rollingHigh20 && upperWick > 2.0 * wickFloor) {
    return "BEAR_SWEEP";
  }
  return null;
}

/**
 * Realistic range-proportional slippage + dynamic spread + gap stop penalty.
 * Never produces zero-slippage phantom fills during crashes or news shocks.
 */
export function computeDynamicSlippageBps(o, h, l, c, baseFeeBps = 6, extraSpreadBps = 0, spreadMultiplier = 1.0) {
  if (!(c > 0 && h >= l)) return baseFeeBps + extraSpreadBps;
  const rangeBps = ((h - l) / c) * 10_000;
  const impactBps = clamp(rangeBps * 0.08, 0.5, 180);
  const spreadBps = clamp((extraSpreadBps > 0 ? extraSpreadBps : 2.0) * spreadMultiplier, 1.0, 600);
  return baseFeeBps + spreadBps * 0.5 + impactBps;
}

/**
 * Evaluates flash crash, vertical long/short squeeze, and micin pump-and-dump kill-switches.
 */
export function evaluateSqueezeAndCrashGuard({
  ret1 = 0,
  ret3 = 0,
  volRatio = 1,
  timeframe = "1m",
  isMicin = false,
  spreadBps = 4,
}) {
  const crashThresh =
    timeframe === "1m"
      ? -0.04
      : timeframe === "5m"
        ? -0.055
        : timeframe === "15m"
          ? -0.08
          : -0.12;
  const squeezeThresh =
    timeframe === "1m"
      ? 0.06
      : timeframe === "5m"
        ? 0.075
        : timeframe === "15m"
          ? 0.09
          : 0.14;

  if (isMicin && (ret1 <= -0.15 || (ret3 <= -0.22 && spreadBps >= 120) || spreadBps >= 200)) {
    return {
      action: "PUMP_DUMP_KILL_SWITCH",
      blockEntries: true,
      forceExitLong: true,
      blockCounterTrendShort: true,
    };
  }

  if (ret1 <= crashThresh) {
    return {
      action: "FLASH_CRASH_GUARD",
      blockEntries: true,
      forceExitLong: true,
      blockCounterTrendShort: false,
    };
  }

  if (Math.abs(ret3) >= squeezeThresh && volRatio >= 2.8) {
    return {
      action: "SQUEEZE_CASCADE_BLOCK",
      blockEntries: true,
      forceExitLong: ret3 < 0,
      blockCounterTrendShort: ret3 > 0,
    };
  }

  return {
    action: "NONE",
    blockEntries: false,
    forceExitLong: false,
    blockCounterTrendShort: false,
  };
}

function isUsDstUtc(year, monthIndex, day) {
  // US DST: 2nd Sunday of March through 1st Sunday of November
  if (monthIndex < 2 || monthIndex > 10) return false;
  if (monthIndex > 2 && monthIndex < 10) return true;
  if (monthIndex === 2) {
    const firstDay = new Date(Date.UTC(year, 2, 1)).getUTCDay();
    const secondSunday = 1 + ((7 - firstDay) % 7) + 7;
    return day >= secondSunday;
  }
  const firstDay = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstSunday = 1 + ((7 - firstDay) % 7);
  return day < firstSunday;
}

// Scheduled FOMC rate decision Wednesdays (8 meetings/year, 2018-2026)
const FOMC_DATES_UTC = [
  "2018-01-31", "2018-03-21", "2018-05-02", "2018-06-13", "2018-08-01", "2018-09-26", "2018-11-08", "2018-12-19",
  "2019-01-30", "2019-03-20", "2019-05-01", "2019-06-19", "2019-07-31", "2019-09-18", "2019-10-30", "2019-12-11",
  "2020-01-29", "2020-03-15", "2020-04-29", "2020-06-10", "2020-07-29", "2020-09-16", "2020-11-05", "2020-12-16",
  "2021-01-27", "2021-03-17", "2021-04-28", "2021-06-16", "2021-07-28", "2021-09-22", "2021-11-03", "2021-12-15",
  "2022-01-26", "2022-03-16", "2022-05-04", "2022-06-15", "2022-07-27", "2022-09-21", "2022-11-02", "2022-12-14",
  "2023-02-01", "2023-03-22", "2023-05-03", "2023-06-14", "2023-07-26", "2023-09-20", "2023-11-01", "2023-12-13",
  "2024-01-31", "2024-03-20", "2024-05-01", "2024-06-12", "2024-07-31", "2024-09-18", "2024-11-07", "2024-12-18",
  "2025-01-29", "2025-03-19", "2025-05-07", "2025-06-18", "2025-07-30", "2025-09-17", "2025-10-29", "2025-12-10",
  "2026-01-28", "2026-03-18", "2026-04-29", "2026-06-17", "2026-07-29", "2026-09-16", "2026-10-28", "2026-12-09",
];

/**
 * Generates sorted US Macro News Calendar (NFP, CPI, FOMC) across startYear..endYear.
 * Returns array of { tsMs, eventType, isoDate } sorted ascending by tsMs.
 */
export function buildMacroNewsCalendar(startYear = 2018, endYear = 2026) {
  const events = [];

  for (let year = startYear; year <= endYear; year++) {
    for (let month = 0; month < 12; month++) {
      // NFP: 1st Friday of every month at 12:30 UTC (DST) / 13:30 UTC (STD)
      const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
      const firstFriday = 1 + ((5 - firstDow + 7) % 7);
      const nfpHour = isUsDstUtc(year, month, firstFriday) ? 12 : 13;
      const nfpTs = Date.UTC(year, month, firstFriday, nfpHour, 30, 0);
      events.push({
        tsMs: nfpTs,
        eventType: "NFP",
        isoDate: new Date(nfpTs).toISOString(),
      });

      // US CPI: Typically 2nd Wednesday of the month (10th-14th) at 12:30/13:30 UTC
      const firstWed = 1 + ((3 - firstDow + 7) % 7);
      const cpiDay = firstWed + 7 <= 14 ? firstWed + 7 : firstWed + 14;
      const clampedCpiDay = Math.min(cpiDay, 15);
      const cpiHour = isUsDstUtc(year, month, clampedCpiDay) ? 12 : 13;
      const cpiTs = Date.UTC(year, month, clampedCpiDay, cpiHour, 30, 0);
      events.push({
        tsMs: cpiTs,
        eventType: "CPI",
        isoDate: new Date(cpiTs).toISOString(),
      });
    }
  }

  for (const dStr of FOMC_DATES_UTC) {
    const [y, m, d] = dStr.split("-").map(Number);
    if (y < startYear || y > endYear) continue;
    const fomcHour = isUsDstUtc(y, m - 1, d) ? 18 : 19;
    const tsMs = Date.UTC(y, m - 1, d, fomcHour, 0, 0);
    events.push({
      tsMs,
      eventType: "FOMC",
      isoDate: new Date(tsMs).toISOString(),
    });
  }

  events.sort((a, b) => a.tsMs - b.tsMs);
  return events;
}

/**
 * Binary-search macro news window classification for any UTC timestamp (ms).
 *   PRE_NEWS:  T-60m .. T-1m   (trim open exposure by 60%, block new entries)
 *   SHOCK:     T0 .. T+15m     (8x spread widening, pause all entries)
 *   POST_NEWS: T+15m .. T+4h   (resume confirmed breakout/trend)
 */
export function classifyMacroNewsWindow(tsMs, calendar) {
  if (!calendar || calendar.length === 0) {
    return { active: false, phase: "NORMAL", eventType: null, spreadMultiplier: 1.0, eventTsMs: null };
  }

  // Binary search first event with ev.tsMs >= tsMs - 4h
  const minTs = tsMs - 4 * 3600_000;
  let lo = 0;
  let hi = calendar.length - 1;
  let idx = calendar.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (calendar[mid].tsMs >= minTs) {
      idx = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  const maxCheck = Math.min(calendar.length, idx + 3);
  for (let i = idx; i < maxCheck; i++) {
    const ev = calendar[i];
    const dtMin = (tsMs - ev.tsMs) / 60_000; // negative = before event, positive = after
    if (dtMin >= 0 && dtMin <= 15) {
      return {
        active: true,
        phase: "SHOCK",
        eventType: ev.eventType,
        spreadMultiplier: 8.0,
        eventTsMs: ev.tsMs,
      };
    }
    if (dtMin >= -60 && dtMin < 0) {
      return {
        active: true,
        phase: "PRE_NEWS",
        eventType: ev.eventType,
        spreadMultiplier: 2.0,
        eventTsMs: ev.tsMs,
      };
    }
    if (dtMin > 15 && dtMin <= 240) {
      return {
        active: true,
        phase: "POST_NEWS",
        eventType: ev.eventType,
        spreadMultiplier: 2.2,
        eventTsMs: ev.tsMs,
      };
    }
  }

  return { active: false, phase: "NORMAL", eventType: null, spreadMultiplier: 1.0, eventTsMs: null };
}
