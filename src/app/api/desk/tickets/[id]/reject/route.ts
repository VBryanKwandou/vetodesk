import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { rejectTicketByOperator } from "@/lib/desk/orchestrator";

export const dynamic = "force-dynamic";

const RejectBodySchema = z
  .object({
    reason: z.string().min(2).max(240).optional(),
    operatorLabel: z.string().min(2).max(64).optional(),
  })
  .optional();

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id || id.length < 4) {
      return NextResponse.json({ error: "Invalid ticket ID." }, { status: 400 });
    }
    let rawBody: unknown = undefined;
    const text = await req.text();
    if (text.trim().length > 0) {
      rawBody = JSON.parse(text);
    }
    const parsed = RejectBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid veto payload." }, { status: 400 });
    }
    const dashboard = await rejectTicketByOperator(
      id,
      parsed.data?.reason ?? "Manual operator veto.",
      parsed.data?.operatorLabel ?? "OPERATOR_VETO"
    );
    return NextResponse.json({ dashboard });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Ticket veto failed.";
    const status = message.includes("not found") ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

