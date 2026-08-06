import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/api-auth";
import { fetchDeliveryNote, renderDeliveryNoteHtml } from "@/lib/direct-delivery-note";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/direct-ordering/dispatch/delivery-note/[id]?format=html|json
// Printable delivery note (no internal UUIDs). Protected: view_direct_manifest.
export async function GET(request: Request, { params }: Ctx) {
  const g = await guardPermission("view_direct_manifest");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const note = await fetchDeliveryNote(id);
    const format = new URL(request.url).searchParams.get("format") ?? "html";
    if (format === "json") return NextResponse.json(note);
    return new NextResponse(renderDeliveryNoteHtml(note), {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load delivery note.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
