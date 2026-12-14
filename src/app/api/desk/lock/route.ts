import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toggleDeskLock } from "@/lib/desk/orchestrator";

export const dynamic = "force-dynamic";

const LockBodySchema = z.object({
  action: z.enum(["LOCK", "UNLOCK"]),
  reason: z.string().min(3).max(240),
  operatorLabel: z.string().min(2).max(64).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = LockBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid lock payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const dashboard = await toggleDeskLock(parsed.data);
    return NextResponse.json({ dashboard });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update desk lock state." },
      { status: 400 }
    );
  }
}

