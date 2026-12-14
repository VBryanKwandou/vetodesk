import { NextRequest, NextResponse } from "next/server";
import { buildAuditMemoPayload, fetchSolanaDevnetTelemetry } from "@/lib/solana/devnet";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const telemetry = await fetchSolanaDevnetTelemetry();
    const auditId = req.nextUrl.searchParams.get("auditId");
    const hash = req.nextUrl.searchParams.get("hash");

    const memo =
      auditId && hash && /^[a-f0-9]{64}$/i.test(hash)
        ? buildAuditMemoPayload(auditId, hash)
        : null;

    return NextResponse.json({ telemetry, memo });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Solana Devnet check failed." },
      { status: 500 }
    );
  }
}

