import { NextResponse } from "next/server";
import { fetchPublicCatalogue, loadLinkContext } from "@/lib/public-ordering";

// Public catalogue for a managed ordering link. No login. Server validates the
// token/link on every load. Returns only active, priced, available items.
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const date = new URL(request.url).searchParams.get("date");

    // No date → return the link's valid service dates so the page can pick one.
    if (!date) {
      const link = await loadLinkContext(token);
      if (!link.ok) return NextResponse.json({ error: link.message }, { status: 404 });
      return NextResponse.json({ serviceDates: link.ctx.serviceDates, currency: link.ctx.currency });
    }

    const result = await fetchPublicCatalogue(token, date);
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: 404 });
    return NextResponse.json(result.catalogue);
  } catch {
    // Generic public-safe error — never leak internals.
    return NextResponse.json({ error: "Unable to load the menu right now." }, { status: 500 });
  }
}
