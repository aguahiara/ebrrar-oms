import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { listDirectOrders, type DirectOrderListFilters } from "@/lib/direct-order-review";
import type { FulfilmentStatus, PaymentStatus, FulfilmentMethod } from "@/lib/direct-order-types";

// List direct customer orders for staff review. Protected: manage_direct_orders.
export async function GET(request: Request) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const p = new URL(request.url).searchParams;
    const filters: DirectOrderListFilters = {
      serviceDate: p.get("serviceDate"),
      submittedFrom: p.get("submittedFrom"),
      submittedTo: p.get("submittedTo"),
      fulfilmentStatus: (p.get("fulfilmentStatus") as FulfilmentStatus | null) || null,
      paymentStatus: (p.get("paymentStatus") as PaymentStatus | null) || null,
      fulfilmentMethod: (p.get("fulfilmentMethod") as FulfilmentMethod | null) || null,
      releaseStatus: (p.get("releaseStatus") as "released" | "unreleased" | null) || null,
      search: p.get("search"),
    };
    return NextResponse.json({ orders: await listDirectOrders(filters) });
  } catch (e) {
    return jsonError(e, "Failed to load direct orders.", 500);
  }
}
