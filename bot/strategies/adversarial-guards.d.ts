export interface SqueezeCrashGuardInput {
  ret1?: number;
  ret3?: number;
  volRatio?: number;
  timeframe?: "1m" | "5m" | "15m" | "1h" | "4h" | "1d" | string;
  isMicin?: boolean;
  spreadBps?: number;
}

export interface SqueezeCrashGuardResult {
  action:
    | "NONE"
    | "FLASH_CRASH_GUARD"
    | "SQUEEZE_CASCADE_BLOCK"
    | "PUMP_DUMP_KILL_SWITCH";
  blockEntries: boolean;
  forceExitLong: boolean;
  blockCounterTrendShort: boolean;
}

export interface MacroNewsEvent {
  tsMs: number;
  eventType: "NFP" | "CPI" | "FOMC";
  isoDate: string;
}

export interface MacroNewsClassification {
  active: boolean;
  phase: "NORMAL" | "PRE_NEWS" | "SHOCK" | "POST_NEWS";
  eventType: "NFP" | "CPI" | "FOMC" | null;
  spreadMultiplier: number;
  eventTsMs: number | null;
}

export function clamp(v: number, lo: number, hi: number): number;

export function detectLiquiditySweep(
  o: number,
  h: number,
  l: number,
  c: number,
  rollingLow20: number,
  rollingHigh20: number,
  atr: number
): "BULL_SWEEP" | "BEAR_SWEEP" | null;

export function computeDynamicSlippageBps(
  o: number,
  h: number,
  l: number,
  c: number,
  baseFeeBps?: number,
  extraSpreadBps?: number,
  spreadMultiplier?: number
): number;

export function evaluateSqueezeAndCrashGuard(
  input: SqueezeCrashGuardInput
): SqueezeCrashGuardResult;

export function buildMacroNewsCalendar(
  startYear?: number,
  endYear?: number
): MacroNewsEvent[];

export function classifyMacroNewsWindow(
  tsMs: number,
  calendar: MacroNewsEvent[]
): MacroNewsClassification;
