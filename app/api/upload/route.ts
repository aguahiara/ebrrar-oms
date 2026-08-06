import { guardPermission } from "@/lib/api-auth";
import {
  fetchAliases,
  fetchMenuItems,
  fetchProteins,
  fetchSwallows,
} from "@/lib/avon-menu";
import {
  buildMatchSummary,
  persistUpload,
  resolveOrders,
} from "@/lib/avon-orders";
import { isCalendarDate } from "@/lib/calendar-date";
import { parseWithConfig, getParserByFormat } from "@/lib/parsers";
import { fetchActiveUploadConfig } from "@/lib/upload-config";
import { supabase } from "@/lib/supabase";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  // Post-8A service-role client is RLS-exempt — enforce permission explicitly.
  const g = await guardPermission("upload_orders");
  if (!g.ok) return g.response;
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const serviceDay = formData.get("serviceDay");
    const customerField = formData.get("customer");
    const customer =
      typeof customerField === "string" && customerField.trim() !== ""
        ? customerField.trim()
        : "AVON";

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file provided." }, { status: 400 });
    }

    if (typeof serviceDay !== "string" || !isCalendarDate(serviceDay)) {
      return NextResponse.json(
        { error: "A valid service day (YYYY-MM-DD) is required." },
        { status: 400 },
      );
    }

    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      return NextResponse.json(
        { error: "Only .xlsx files are allowed." },
        { status: 400 },
      );
    }

    const { data: customerRow } = await supabase
      .from("customer")
      .select("id, parser_format")
      .eq("display_name", customer)
      .maybeSingle();

    if (!customerRow) {
      return NextResponse.json(
        { error: `Customer ${customer} not found.` },
        { status: 404 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    // ── Parser resolution ────────────────────────────────────────────────────
    // Priority: active customer_upload_config → legacy parser_format.
    // This lets existing customers continue working unchanged while new/migrated
    // customers use the flexible configurable engine.
    const uploadConfig = await fetchActiveUploadConfig(customerRow.id as string);
    const orders = uploadConfig
      ? parseWithConfig(buffer, uploadConfig)
      : getParserByFormat(customerRow.parser_format as string | null)(buffer);

    // Pass serviceDay as serviceWeekStart so the version resolver uses the
    // correct published menu for this upload's service week (Mon–Fri window).
    const [menuItems, aliases, proteins, swallows] = await Promise.all([
      fetchMenuItems(customer, serviceDay),
      fetchAliases(customer, serviceDay),
      fetchProteins(customer, serviceDay),
      fetchSwallows(customer, serviceDay),
    ]);
    const resolved = await resolveOrders(
      orders,
      menuItems,
      aliases,
      proteins,
      swallows,
    );
    const { batchId, linesInserted, exceptionsInserted, duplicatesSkipped } =
      await persistUpload({
        customerDisplayName: customer,
        serviceDay,
        sourceFilename: file.name,
        orders: resolved,
      });
    const summary = buildMatchSummary(resolved);

    return NextResponse.json({
      ...summary,
      batchId,
      linesInserted,
      exceptionsInserted,
      duplicatesSkipped,
      customerId: customerRow.id as string,
      customerName: customer,
      serviceDay,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to process the Excel file.";

    const status =
      message.includes("Missing required column") ||
      message.includes("Workbook has no sheets") ||
      message.includes("Sheet is empty") ||
      message.includes("service day") ||
      message.includes("No upload parser registered") ||
      message.includes("header row") ||
      message.includes("not found in header") ||
      message.includes("No weekday sheets found") ||
      message.includes("No valid summary rows")
        ? 400
        : 500;

    return NextResponse.json({ error: message }, { status });
  }
}
