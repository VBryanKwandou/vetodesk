import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { approveAndExecuteTicket } from "@/lib/desk/orchestrator";

export const dynamic = "force-dynamic";

const ApproveBodySchema = z
  .object({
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
    const parsed = ApproveBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid approval payload." }, { status: 400 });
    }
    const result = await approveAndExecuteTicket(
      id,
      parsed.data?.operatorLabel ?? "OPERATOR_CONSOLE"
    );
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Ticket approval failed.";
    const status = message.includes("not found") ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

