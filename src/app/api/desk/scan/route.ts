import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runLiveDeskScan } from "@/lib/desk/orchestrator";

export const dynamic = "force-dynamic";

const ScanBodySchema = z
  .object({
    focusAsset: z.string().min(3).max(20).optional(),
  })
  .optional();

export async function POST(req: NextRequest) {
  try {
    let rawBody: unknown = undefined;
    const text = await req.text();
    if (text.trim().length > 0) {
      rawBody = JSON.parse(text);
    }
    const parsed = ScanBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid scan payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const result = await runLiveDeskScan(parsed.data?.focusAsset);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Scan execution failed." },
      { status: 500 }
    );
  }
}

