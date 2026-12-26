import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getLatestDevnetProof } from "@/lib/solana/devnet-proof";
import { runStrategyOptimization } from "@/lib/strategy/engine";
import { fetchHourlyOhlcv, StrategyAsset } from "@/lib/strategy/ohlcv";

export const dynamic = "force-dynamic";

const OptimizeBodySchema = z.object({
  asset: z.enum(["SOL-USD", "BTC-USD", "ETH-USD"]).default("SOL-USD"),
  capitalSol: z.number().min(10).max(1_000_000).default(1000),
});

async function handleOptimize(asset: StrategyAsset, capitalSol: number) {
  const dataset = await fetchHourlyOhlcv(asset, false);
  const report = runStrategyOptimization(dataset, capitalSol);
  const devnetProof = getLatestDevnetProof();
  return NextResponse.json({ report, devnetProof });
}

export async function GET(req: NextRequest) {
  try {
    const assetParam = req.nextUrl.searchParams.get("asset") || "SOL-USD";
    const capitalParam = Number(req.nextUrl.searchParams.get("capitalSol") || "1000");
    const parsed = OptimizeBodySchema.safeParse({
      asset: assetParam,
      capitalSol: Number.isFinite(capitalParam) ? capitalParam : 1000,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid optimize parameters.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    return await handleOptimize(parsed.data.asset, parsed.data.capitalSol);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Strategy optimization failed." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const text = await req.text();
    const raw = text.trim().length > 0 ? JSON.parse(text) : {};
    const parsed = OptimizeBodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid optimize payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    return await handleOptimize(parsed.data.asset, parsed.data.capitalSol);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Strategy optimization failed." },
      { status: 500 }
    );
  }
}
