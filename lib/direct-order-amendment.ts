// Server-only orchestration for Activity 8D: controlled amendments, safe
// production regeneration, and cancellation of direct customer orders.
//
// Amendments use REVISIONED snapshots (create_direct_order_revision) — history is
// immutable, current totals recompute from the new revision only, and the
// Activity 8A payment ledger is never edited (balance/overpayment recalculate
// from it). Regeneration soft-deletes prior operational lines and explodes the
// new snapshot into a NEW batch (regenerate_direct_order_production) so old and
// new production are never counted together. Uses the SERVICE-ROLE client;
// permission + eligibility are enforced by the calling API route.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { planExplosion, validateExplosionPlan } from "@/lib/combos";
import { evaluateDirectOrderRelease } from "@/lib/direct-order-release";
import {
  planAmendment,
  buildRevisionDiff,
  type AmendmentEntry,
  type CurrentComponent,
  type CurrentItem,
  type RevisionSnapshot,
} from "@/lib/direct-order-amendment-diff";

type Svc = ReturnType<typeof createSupabaseServiceClient>;

function friendly(message: string): Error {
  return new Error(message.replace(/^ERROR:\s*/i, "").trim() || "Operation failed.");
}
async function rpc<T>(svc: Svc, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await svc.rpc(fn, args);
  if (error) throw friendly(error.message);
  return data as T;
}

// ─── Amendment (create a new revision) ────────────────────────────────────────

export type AmendmentInput = {
  reason: string;
  entries: AmendmentEntry[];
  fulfilmentMethod?: string | null;
  deliveryZoneId?: string | null;
  deliveryZoneName?: string | null;
  address?: string | null;
  deliveryInstructions?: string | null;
  customerNotes?: string | null;
  internalNotes?: string | null;
  deliveryCharge?: number | null;
  idempotencyKey?: string | null;
};

async function loadCurrent(svc: Svc, orderId: string): Promise<{ items: CurrentItem[]; components: CurrentComponent[] }> {
  const [{ data: items }, { data: comps }] = await Promise.all([
    svc
      .from("direct_order_items")
      .select("id, item_type, direct_combo_id, name_snapshot, description_snapshot, image_ref_snapshot, quantity, unit_price_snapshot, price_source, currency, sort_order")
      .eq("direct_order_id", orderId)
      .eq("is_current", true)
      .order("sort_order"),
    svc
      .from("direct_order_item_components")
      .select("direct_order_item_id, component_type, source_kind, menu_item_id, menu_component_id, name_snapshot, quantity, cut, size, subtype, unit_price_snapshot, line_total_snapshot, retail_price_id, is_priced, operational_treatment, sort_order")
      .eq("direct_order_id", orderId)
      .order("sort_order"),
  ]);
  return {
    items: (items ?? []) as CurrentItem[],
    components: (comps ?? []) as CurrentComponent[],
  };
}

export async function amendDirectOrder(
  orderId: string,
  actor: string,
  input: AmendmentInput,
): Promise<{
  revision_no: number;
  change_kind: string;
  regeneration_required: boolean;
  packaging_reset: boolean;
  payment_impact: string;
  grand_total_after: number;
  balance_due: number;
}> {
  if (!input.reason || !input.reason.trim()) throw friendly("An amendment reason is required.");
  if (!Array.isArray(input.entries) || input.entries.length === 0) {
    throw friendly("An amended order must keep at least one item.");
  }
  const svc = createSupabaseServiceClient();
  const current = await loadCurrent(svc, orderId);
  const plan = planAmendment(current, input.entries);

  const payload: Record<string, unknown> = {
    direct_order_id: orderId,
    actor,
    reason: input.reason.trim(),
    production_impact: plan.productionImpact,
    items: plan.items,
    idempotency_key: input.idempotencyKey ?? null,
  };
  if (input.fulfilmentMethod) payload.fulfilment_method = input.fulfilmentMethod;
  if (input.deliveryZoneId !== undefined) payload.delivery_zone_id = input.deliveryZoneId;
  if (input.deliveryZoneName !== undefined) payload.delivery_zone_snapshot = input.deliveryZoneName;
  if (input.address !== undefined) payload.address = input.address;
  if (input.deliveryInstructions !== undefined) payload.delivery_instructions = input.deliveryInstructions;
  if (input.customerNotes !== undefined) payload.customer_notes = input.customerNotes;
  if (input.internalNotes !== undefined) payload.internal_notes = input.internalNotes;
  if (input.deliveryCharge != null) payload.delivery_charge = String(input.deliveryCharge);

  return rpc(svc, "create_direct_order_revision", { p: payload });
}

// ─── Regeneration (soft-delete old lines + explode new snapshot) ──────────────

export async function regenerateProduction(
  orderId: string,
  actor: string,
  override?: { provided: boolean; reason: string | null },
): Promise<{ old_batch_id: string; new_batch_id: string; already_current: boolean; order_line_count?: number; protein_line_count?: number }> {
  const svc = createSupabaseServiceClient();

  // Build the operational plan from the CURRENT (amended) snapshot.
  const { input } = await evaluateDirectOrderRelease(orderId);
  if (!input) throw friendly("Order snapshot could not be loaded for regeneration.");
  const plan = planExplosion(input);
  const check = validateExplosionPlan(input, plan);
  if (!check.ok) throw friendly("The amended snapshot could not be exploded safely.");

  return rpc(svc, "regenerate_direct_order_production", {
    p_direct_order_id: orderId,
    p_plan: plan,
    p_actor: actor,
    p_override: override?.provided ?? false,
    p_override_reason: override?.reason ?? null,
  });
}

// ─── Cancellation ─────────────────────────────────────────────────────────────

export async function cancelDirectOrder(
  orderId: string,
  actor: string,
  reason: string,
  elevated: boolean,
): Promise<{ status: string; idempotent: boolean; soft_deleted_lines?: number; finance_review_required?: boolean }> {
  if (!reason || !reason.trim()) throw friendly("A cancellation reason is required.");
  const svc = createSupabaseServiceClient();
  return rpc(svc, "cancel_direct_order", {
    p_direct_order_id: orderId,
    p_actor: actor,
    p_reason: reason.trim(),
    p_elevated: elevated,
  });
}

// ─── Revision history + diff ──────────────────────────────────────────────────

export type RevisionHistory = {
  currentRevision: number;
  revisions: Array<{
    revisionNo: number;
    changeKind: string | null;
    reason: string | null;
    grandTotalBefore: number | null;
    grandTotalAfter: number | null;
    paymentImpact: string | null;
    productionImpact: boolean;
    packagingImpact: boolean;
    priorBatchId: string | null;
    newBatchId: string | null;
    createdAt: string;
  }>;
  itemRevisions: Array<{ revisionNo: number; items: Array<{ name: string; itemType: string; quantity: number; lineTotal: number }> }>;
  latestDiff: ReturnType<typeof buildRevisionDiff> | null;
};

export async function fetchRevisionHistory(orderId: string): Promise<RevisionHistory> {
  const svc = createSupabaseServiceClient();
  const [{ data: revs }, { data: items }] = await Promise.all([
    svc
      .from("direct_order_revisions")
      .select("revision_no, change_kind, reason, grand_total_before, grand_total_after, payment_impact, production_impact, packaging_impact, prior_batch_id, new_batch_id, created_at")
      .eq("direct_order_id", orderId)
      .order("created_at", { ascending: true }),
    svc
      .from("direct_order_items")
      .select("revision_no, name_snapshot, item_type, quantity, line_total_snapshot, is_current")
      .eq("direct_order_id", orderId)
      .order("revision_no"),
  ]);

  // Group items by revision_no to reconstruct each revision's item set.
  const byRev = new Map<number, RevisionSnapshot>();
  let currentRevision = 0;
  for (const it of (items ?? []) as Array<{ revision_no: number; name_snapshot: string; item_type: string; quantity: number; line_total_snapshot: number; is_current: boolean }>) {
    if (it.is_current) currentRevision = Math.max(currentRevision, it.revision_no);
    const snap = byRev.get(it.revision_no) ?? { revisionNo: it.revision_no, items: [], subtotal: 0 };
    snap.items.push({ name: it.name_snapshot, itemType: it.item_type, quantity: it.quantity, lineTotal: Number(it.line_total_snapshot) || 0 });
    snap.subtotal += Number(it.line_total_snapshot) || 0;
    byRev.set(it.revision_no, snap);
  }
  const itemRevisions = [...byRev.values()].sort((a, b) => a.revisionNo - b.revisionNo);

  let latestDiff: RevisionHistory["latestDiff"] = null;
  if (itemRevisions.length >= 2) {
    latestDiff = buildRevisionDiff(itemRevisions[itemRevisions.length - 2], itemRevisions[itemRevisions.length - 1]);
  }

  return {
    currentRevision,
    revisions: ((revs ?? []) as Array<Record<string, unknown>>).map((r) => ({
      revisionNo: r.revision_no as number,
      changeKind: (r.change_kind as string | null) ?? null,
      reason: (r.reason as string | null) ?? null,
      grandTotalBefore: r.grand_total_before != null ? Number(r.grand_total_before) : null,
      grandTotalAfter: r.grand_total_after != null ? Number(r.grand_total_after) : null,
      paymentImpact: (r.payment_impact as string | null) ?? null,
      productionImpact: Boolean(r.production_impact),
      packagingImpact: Boolean(r.packaging_impact),
      priorBatchId: (r.prior_batch_id as string | null) ?? null,
      newBatchId: (r.new_batch_id as string | null) ?? null,
      createdAt: r.created_at as string,
    })),
    itemRevisions: itemRevisions.map((s) => ({ revisionNo: s.revisionNo, items: s.items })),
    latestDiff,
  };
}
