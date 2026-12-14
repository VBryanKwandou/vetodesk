import { NextRequest, NextResponse } from "next/server";
import { getDeskDashboard } from "@/lib/desk/orchestrator";
import { listWorkspaceIndex } from "@/lib/desk/storage";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const refresh = req.nextUrl.searchParams.get("refresh") === "1";
    const dashboard = await getDeskDashboard(refresh);
    const workspaceIndex = listWorkspaceIndex();
    return NextResponse.json({ dashboard, workspaceIndex });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load desk state." },
      { status: 500 }
    );
  }
}

