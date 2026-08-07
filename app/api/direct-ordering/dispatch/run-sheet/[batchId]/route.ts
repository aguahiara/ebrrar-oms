import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/api-auth";
import { fetchRunSheet } from "@/lib/direct-delivery-ops";
import { renderRunSheetHtml } from "@/lib/direct-dispatch-docs";

type Ctx = { params: Promise<{ batchId: string }> };

// GET /api/direct-ordering/dispatch/run-sheet/[batchId]?format=json|html
// The driver run sheet. Protected: view_driver_run_sheet.
export async function GET(request: Request, { params }: Ctx) {
  const g = await guardPermission("view_driver_run_sheet");
  if (!g.ok) return g.response;
  try {
    const { batchId } = await params;
    const rs = await fetchRunSheet(batchId);
    const format = new URL(request.url).searchParams.get("format") ?? "json";
    if (format === "html") {
      return new NextResponse(renderRunSheetHtml(rs), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    return NextResponse.json(rs);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load run sheet.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
