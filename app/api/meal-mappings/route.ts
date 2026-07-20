import { NextResponse } from "next/server";
import { getAppSession } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import {
  fetchMealCategoryMappings,
  replaceMealCategoryMappings,
  type UpsertMealMappingInput,
} from "@/lib/meal-mappings";

export async function GET() {
  const session = await getAppSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const mappings = await fetchMealCategoryMappings();
    return NextResponse.json(mappings);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load mappings.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const session = await getAppSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Spec §10: only Catering/Operations admin roles may modify portion rules.
  if (!hasPermission(session.selectedRole.role, "manage_portion_profiles")) {
    return NextResponse.json(
      { error: "You do not have permission to edit meal category mappings." },
      { status: 403 },
    );
  }

  try {
    const body = await request.json();
    if (!Array.isArray(body?.mappings)) {
      return NextResponse.json(
        { error: "Request body must contain a mappings array." },
        { status: 400 },
      );
    }
    const saved = await replaceMealCategoryMappings(
      body.mappings as UpsertMealMappingInput[],
    );
    return NextResponse.json(saved);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save mappings.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
