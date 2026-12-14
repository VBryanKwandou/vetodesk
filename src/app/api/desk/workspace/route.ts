import { NextRequest, NextResponse } from "next/server";
import { PolicyViolationError } from "@/lib/desk/guards";
import { listWorkspaceIndex, readWorkspaceFileSafe } from "@/lib/desk/storage";
import { WorkspaceFolderSchema } from "@/lib/desk/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const folderParam = req.nextUrl.searchParams.get("folder");
    const fileParam = req.nextUrl.searchParams.get("file");

    if (!folderParam && !fileParam) {
      return NextResponse.json({ folders: listWorkspaceIndex() });
    }

    const folderParsed = WorkspaceFolderSchema.safeParse(folderParam);
    if (!folderParsed.success) {
      return NextResponse.json({ error: "Invalid workspace folder." }, { status: 400 });
    }

    if (!fileParam) {
      const all = listWorkspaceIndex();
      return NextResponse.json({
        folder: folderParsed.data,
        files: all[folderParsed.data],
      });
    }

    const content = readWorkspaceFileSafe(folderParsed.data, fileParam);
    return NextResponse.json({
      folder: folderParsed.data,
      file: fileParam,
      content,
    });
  } catch (err) {
    if (err instanceof PolicyViolationError) {
      const status = err.code === "FILE_NOT_FOUND" ? 404 : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Workspace read failed." },
      { status: 500 }
    );
  }
}

