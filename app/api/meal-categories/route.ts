import { NextResponse } from "next/server";
import { getAppSession } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import {
  fetchMealCategories,
  saveMealCategories,
  type UpsertMealCategoryInput,
} from "@/lib/meal-categories";

export async function GET(request: Request) {
  const session = await getAppSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { searchParams } = new URL(request.url);
    const activeOnly = searchParams.get("active") === "true";
    const categories = await fetchMealCategories({ activeOnly });
    return NextResponse.json(categories);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load categories.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const session = await getAppSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Spec §10 (Phase 1): only Catering/Operations admin roles manage categories.
  if (!hasPermission(session.selectedRole.role, "manage_portion_profiles")) {
    return NextResponse.json(
      { error: "You do not have permission to edit meal categories." },
      { status: 403 },
    );
  }

  try {
    const body = await request.json();
    if (!Array.isArray(body?.categories)) {
      return NextResponse.json(
        { error: "Request body must contain a categories array." },
        { status: 400 },
      );
    }
    const saved = await saveMealCategories(
      body.categories as UpsertMealCategoryInput[],
    );
    return NextResponse.json(saved);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save categories.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
