import { NextResponse } from "next/server";
import { fetchMultiRpcHealth } from "@/lib/rpc/multi-rpc";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const report = await fetchMultiRpcHealth();
    return NextResponse.json(report);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to fetch multi-RPC telemetry." },
      { status: 500 }
    );
  }
}
