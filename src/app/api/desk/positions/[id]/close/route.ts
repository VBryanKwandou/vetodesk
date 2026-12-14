import { NextRequest, NextResponse } from "next/server";
import { closePaperPosition } from "@/lib/desk/orchestrator";

export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id || id.length < 4) {
      return NextResponse.json({ error: "Invalid position ID." }, { status: 400 });
    }
    const result = await closePaperPosition(id);
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to close paper position.";
    const status = message.includes("not found") ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

